import type { Activity, LngLat, Mode, Segment } from "@/types";
import { ACTIVITY_TO_PROFILE } from "@/types";
import { formatDistance, haversine, lineLength } from "@/lib/geo/distance";
import { fetchProfile } from "@/lib/geo/elevation";
import type { SharedRoute } from "@/lib/geo/hash";
import { dedupe, nearestOnLine, samePoint } from "@/lib/geo/line";
import { generateLoop } from "@/lib/loop/generate";
import { fetchMatch, fetchRoute, ServiceError } from "@/lib/mapbox/client";
import { randomSeed } from "@/lib/random";
import { readPrefs, writePrefs } from "@/lib/storage";
import { currentLoops, useTrace, type LoopOption } from "@/lib/store";
import {
  anchorRange,
  anchorsOf,
  grabRange,
  isClosed,
  joinLegs,
  makeSegment,
  mergedLine,
  redrawnStretch,
  reverseRoute,
  routeEnd,
  routeStart,
  sliceRoute,
  splitRoute,
  totalDistance,
} from "./edit";
import { traceStroke } from "./stroke";

/**
 * Everything that changes the route goes through here.
 *
 * Changes that need the routing service run one at a time, in the order they
 * were asked for, and each reads the route only when its turn comes: three
 * quick taps give three joined legs however the responses arrive. Undo, clear
 * and loading a route abort whatever is waiting, so a late response can't
 * bring back something that has been removed.
 */

const get = useTrace.getState;
const profileNow = () => ACTIVITY_TO_PROFILE[get().activity];

let queue: Promise<void> = Promise.resolve();
let controller = new AbortController();

function enqueue(task: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const { signal } = controller;
  get().set({ pending: get().pending + 1, notice: null });
  queue = queue.then(async () => {
    try {
      if (!signal.aborted) await task(signal);
    } catch (err) {
      if (!signal.aborted) get().notify("error", (err as Error).message);
    } finally {
      get().set({ pending: get().pending - 1 });
    }
  });
  return queue;
}

/** Drop everything waiting or in flight. True if there was anything. */
export function cancelPending(): boolean {
  if (get().pending === 0) return false;
  controller.abort();
  controller = new AbortController();
  get().set({ stroke: [], loopProgress: null });
  return true;
}

/** Route through points, returning a line that starts and ends where the road network does. */
async function routed(points: LngLat[], signal: AbortSignal, profile = profileNow()): Promise<LngLat[]> {
  const { geometry } = await fetchRoute(points, profile, signal);
  signal.throwIfAborted();
  if (geometry.length < 2 || lineLength(geometry) < 1) throw new Error("Those points are at the same spot on the road.");
  return geometry;
}

/* ── Drawing and points ─────────────────────────────────────────────────── */

/** Further than this and it's a new route, not more of the old one. */
const FAR_STROKE_M = 20_000;
const FAR_POINT_M = 100_000;

/** `fresh` starts a new route instead of adding to the one there. */
export function addPoint(p: LngLat, fresh = false) {
  const profile = profileNow();
  return enqueue(async (signal) => {
    const { segments, pin } = get();
    const from = routeEnd(segments) ?? pin;
    if (!from || fresh) {
      get().commit({ pin: p, ...(fresh ? { segments: [], name: "", savedId: null } : {}) });
      return;
    }
    if (haversine(from, p) > FAR_POINT_M) {
      offerFresh("That's a long way from your route.", () => addPoint(p, true));
      return;
    }
    const leg = makeSegment("waypoint", profile, await routed([from, p], signal, profile));
    get().commit({ segments: joinLegs([...segments, leg]), pin: null });
  });
}

function offerFresh(text: string, run: () => void) {
  get().notify("error", text, { label: "Start a new route here", run });
}

/** Put a point on the line where it was tapped, changing nothing else. Returns its number. */
export function insertPoint(at: number): number {
  const { segments } = get();
  const [next, index] = splitRoute(segments, at);
  if (next !== segments) get().commit({ segments: next });
  return index;
}

/**
 * Which end of the route a stroke carries on from. Drawing out from the start,
 * or in towards either end, is as clear a wish as drawing on from the finish.
 */
function attach(stroke: LngLat[], start: LngLat | null, end: LngLat | null, reachM: number) {
  const [first, last] = [stroke[0], stroke[stroke.length - 1]];
  const near = (a: LngLat, b: LngLat | null) => b !== null && haversine(a, b) <= reachM;
  if (near(first, end)) return { to: "end", flip: false, closes: start !== end && near(last, start) };
  if (near(last, end)) return { to: "end", flip: true, closes: start !== end && near(first, start) };
  if (near(last, start)) return { to: "start", flip: false, closes: false };
  if (near(first, start)) return { to: "start", flip: true, closes: false };
  return { to: "end", flip: false, closes: false };
}

/**
 * Turn a finished stroke into route: more of it at either end, or a replacement
 * for a stretch it was drawn over. `fresh` starts a new route instead.
 */
export function addStroke(raw: LngLat[], metersPerPixel: number, fresh = false) {
  const profile = profileNow();
  return enqueue(async (signal) => {
    get().set({ stroke: raw });
    try {
      const { segments, pin } = fresh ? { segments: [], pin: null } : get();
      const reach = Math.max(25, metersPerPixel * 24);
      const stretch = redrawnStretch(segments, raw, reach);
      const start = routeStart(segments) ?? pin;
      const end = routeEnd(segments) ?? pin;
      const join = attach(raw, start, end, reach);
      if (!stretch && end && haversine(end, raw[0]) > FAR_STROKE_M && join.to === "end" && !join.flip) {
        offerFresh("That's a long way from your route.", () => addStroke(raw, metersPerPixel, true));
        get().set({ stroke: [] });
        return;
      }
      const services = {
        match: (points: LngLat[], radius: number, s?: AbortSignal) => fetchMatch(points, profile, radius, s),
        route: (points: LngLat[], s?: AbortSignal) => fetchRoute(points, profile, s),
      };
      const traced = await traceStroke(raw, metersPerPixel, services, signal);
      signal.throwIfAborted();

      let straightM = traced.straightM;
      const connect = async (a: LngLat, b: LngLat): Promise<LngLat[]> => {
        const gap = haversine(a, b);
        if (gap < 12) return [a, b];
        try {
          return await routed([a, b], signal, profile);
        } catch (err) {
          // Only "there's no way through" justifies a straight line. If the service is down, say so.
          if (signal.aborted || err instanceof ServiceError) throw err;
          straightM += gap;
          return [a, b];
        }
      };

      let next: Segment[];
      let joinedM = 0;
      if (stretch?.across) {
        // Over the start of a loop: keep the middle, and start again where the new line passes the old start.
        const backwards = stretch.from < stretch.to;
        const coords = backwards ? [...traced.coords].reverse() : traced.coords;
        const kept = sliceRoute(segments, Math.min(stretch.from, stretch.to), Math.max(stretch.from, stretch.to));
        const [lead, exit] = await Promise.all([
          connect(routeEnd(kept)!, coords[0]),
          connect(coords[coords.length - 1], routeStart(kept)!),
        ]);
        const fresh = dedupe([...lead, ...coords, ...exit]);
        const cut = nearestOnLine(fresh, routeStart(segments)!).dist;
        const drawn = [makeSegment("freehand", profile, fresh)];
        next = closeExactly(joinLegs([...sliceRoute(drawn, cut, Infinity), ...kept, ...sliceRoute(drawn, 0, cut)]));
      } else if (stretch) {
        const backwards = stretch.from > stretch.to;
        const [a, b] = backwards ? [stretch.to, stretch.from] : [stretch.from, stretch.to];
        const coords = backwards ? [...traced.coords].reverse() : traced.coords;
        const head = sliceRoute(segments, 0, a);
        const tail = sliceRoute(segments, b, Infinity);
        const before = routeEnd(head);
        const after = routeStart(tail);
        const [lead, exit] = await Promise.all([
          before ? connect(before, coords[0]) : [],
          after ? connect(coords[coords.length - 1], after) : [],
        ]);
        next = joinLegs([...head, makeSegment("freehand", profile, [...lead, ...coords, ...exit]), ...tail]);
        if (isClosed(segments)) next = closeExactly(next);
      } else {
        const coords = join.flip ? [...traced.coords].reverse() : traced.coords;
        const [a, b] = join.to === "end" ? [end, coords[0]] : [coords[coords.length - 1], start!];
        const unjoined = straightM;
        const link = a ? await connect(a, b) : [];
        if (straightM > unjoined && straightM - unjoined > 50) {
          // Never invent a line across a river to hold two bits of route together.
          offerFresh("There's no way by road or path from your route to there.", () => addStroke(raw, metersPerPixel, true));
          get().set({ stroke: [] });
          return;
        }
        if (join.to === "end") {
          const home = join.closes ? await connect(coords[coords.length - 1], start!) : [];
          next = joinLegs([...segments, makeSegment("freehand", profile, [...link, ...coords, ...home])]);
          if (join.closes) next = closeExactly(next);
        } else {
          next = joinLegs([makeSegment("freehand", profile, [...coords, ...link]), ...segments]);
        }
        joinedM = lineLength(link);
      }
      get().commit({
        segments: next,
        pin: null,
        settle: { from: raw, to: traced.coords },
        ...(fresh ? { name: "", savedId: null } : {}),
      });
      get().set({ stroke: [] });
      if (straightM > 50) {
        get().notify("info", "Part of this has no road or path, so it's joined by a straight line.", { label: "Undo", run: undo });
      } else if (!traced.faithful) {
        get().notify("info", "The roads here don't follow your line closely.", { label: "Undo", run: undo });
      } else if (joinedM > Math.max(300, lineLength(traced.coords))) {
        const { units } = get();
        get().notify("info", `Added ${formatDistance(joinedM, units)} ${units} to join your line to the route.`, { label: "Undo", run: undo });
      } else if (!readPrefs().hinted) {
        writePrefs({ hinted: true });
        get().notify("info", "Not quite right? Draw over any part to replace it.");
      }
    } catch (err) {
      // Leave a failed drawing up for a moment: it shows what the message is about.
      if (!signal.aborted) {
        setTimeout(() => {
          if (get().stroke === raw) get().set({ stroke: [] });
        }, 2000);
      }
      throw err;
    }
  });
}

/* ── Editing what's there ───────────────────────────────────────────────── */

/** Re-route between two distances, through `via`. Everything outside stays as it is. */
async function reroute(segments: Segment[], from: number, to: number, via: LngLat | null, signal: AbortSignal) {
  const line = mergedLine(segments);
  const head = sliceRoute(segments, 0, from);
  const tail = sliceRoute(segments, to, Infinity);
  const inner = sliceRoute(segments, from, to);
  const profile = inner[0]?.profile ?? profileNow();
  const a = routeEnd(head) ?? (from <= 0.5 ? line[0] : null);
  const b = routeStart(tail) ?? line[line.length - 1];
  const legs = via
    ? await Promise.all([routed([a!, via], signal, profile), routed([via, b], signal, profile)])
    : [await routed([a!, b], signal, profile)];
  const next = joinLegs([...head, ...legs.map((l) => makeSegment("waypoint", profile, l)), ...tail]);
  // Routing can nudge an end by a hair, which mustn't open up a loop.
  return isClosed(segments) ? closeExactly(next) : next;
}

/** The line was grabbed `at` metres along and dropped at p. */
export function bendRoute(at: number, grabbed: LngLat, p: LngLat) {
  return enqueue(async (signal) => {
    const { segments } = get();
    const [from, to] = grabRange(segments, at, haversine(grabbed, p));
    get().commit({ segments: await reroute(segments, from, to, p, signal) });
  });
}

export function moveAnchor(index: number, p: LngLat) {
  return enqueue(async (signal) => {
    const { segments, pin } = get();
    const anchor = anchorsOf(segments)[index];
    if (!anchor) {
      if (pin) get().commit({ pin: p });
      return;
    }
    const moved = haversine(anchor.coord, p);
    const total = totalDistance(segments);
    const profile = profileNow();
    if (index === 0) {
      const [, to] = anchorRange(segments, 0, moved);
      if (isClosed(segments)) {
        // The start of a loop is also its finish: move both.
        const [back] = anchorRange(segments, segments.length, moved);
        const from = Math.min(to, total / 2);
        const until = Math.max(back, total / 2);
        const middle = sliceRoute(segments, from, until);
        const first = routeStart(middle) ?? mergedLine(segments)[0];
        const last = routeEnd(middle) ?? first;
        const [out, home] = await Promise.all([routed([p, first], signal), routed([last, p], signal)]);
        const legs = joinLegs([makeSegment("waypoint", profile, out), ...middle, makeSegment("waypoint", profile, home)]);
        get().commit({ segments: closeExactly(legs) });
        return;
      }
      const tail = sliceRoute(segments, to, Infinity);
      const next = routeStart(tail) ?? routeEnd(segments)!;
      const leg = makeSegment("waypoint", profile, await routed([p, next], signal));
      get().commit({ segments: joinLegs([leg, ...tail]) });
      return;
    }
    if (index === segments.length) {
      const [from] = anchorRange(segments, index, moved);
      const head = sliceRoute(segments, 0, from);
      const prev = routeEnd(head) ?? routeStart(segments)!;
      const leg = makeSegment("waypoint", profile, await routed([prev, p], signal));
      get().commit({ segments: joinLegs([...head, leg]) });
      return;
    }
    const [from, to] = anchorRange(segments, index, moved);
    get().commit({ segments: await reroute(segments, from, to, p, signal) });
  }).then(() => {
    // Looking for loops again should set out from where the start was put.
    const { mode, segments, set } = get();
    if (index === 0 && mode === "loop" && segments.length) set({ loopStart: routeStart(segments) });
  });
}

export function removeAnchor(index: number) {
  return enqueue(async (signal) => {
    const { segments } = get();
    if (segments.length === 0) {
      get().commit({ pin: null });
    } else if (segments.length === 1) {
      // Two points: taking one away leaves the other as a lone start.
      get().commit({ segments: [], pin: index === 0 ? routeEnd(segments) : routeStart(segments) });
    } else if (index === 0) {
      get().commit({ segments: segments.slice(1) });
    } else if (index === segments.length) {
      get().commit({ segments: segments.slice(0, -1) });
    } else {
      const [from, to] = anchorRange(segments, index, 0);
      get().commit({ segments: await reroute(segments, from, to, null, signal) });
    }
  });
}

export function backToStart() {
  const profile = profileNow();
  return enqueue(async (signal) => {
    const { segments } = get();
    const a = routeEnd(segments);
    const b = routeStart(segments);
    if (!a || !b || isClosed(segments)) return;
    const leg = makeSegment("waypoint", profile, haversine(a, b) < 12 ? [a, b] : await routed([a, b], signal, profile));
    get().commit({ segments: closeExactly(joinLegs([...segments, leg])) });
  });
}

/** Return along the same roads. */
export function outAndBack() {
  return enqueue(async () => {
    const { segments } = get();
    if (segments.length === 0 || isClosed(segments)) return;
    get().commit({ segments: joinLegs([...segments, ...reverseRoute(segments)]) });
  });
}

export function reverse() {
  return enqueue(async () => {
    const { segments } = get();
    if (segments.length) get().commit({ segments: reverseRoute(segments) });
  });
}

/** Make the last point the very first one, so the route counts as a loop. */
function closeExactly(segments: Segment[]): Segment[] {
  const start = routeStart(segments);
  const last = segments[segments.length - 1];
  if (!start || !last || samePoint(start, last.coords[last.coords.length - 1])) return segments;
  return [...segments.slice(0, -1), { ...last, coords: [...last.coords, start] }];
}

export function changeMode(mode: Mode) {
  const { segments, loopStart, set } = get();
  // With a route on the map, a loop most likely starts where it does.
  const start = mode === "loop" ? (routeStart(segments) ?? loopStart) : loopStart;
  set({ mode, notice: null, loopStart: start });
}

/** Changing between foot and bike: offer to re-route, since the shape may be hand-made. */
export function changeActivity(activity: Activity) {
  const { segments, set, notify } = get();
  set({ activity });
  const profile = ACTIVITY_TO_PROFILE[activity];
  if (!segments.some((s) => s.profile !== profile)) return;
  const foot = profile === "walking";
  notify("info", foot ? "This route was made for cycling." : "This route was made on foot.", {
    label: foot ? "Re-route on foot" : "Re-route for cycling",
    run: rerouteAll,
  });
}

function rerouteAll() {
  const profile = profileNow();
  return enqueue(async (signal) => {
    const { segments } = get();
    const next: Segment[] = [];
    for (const s of segments) {
      if (s.profile === profile) {
        next.push(s);
      } else if (s.mode === "waypoint") {
        const leg = await routed([routeEnd(next) ?? s.coords[0], s.coords[s.coords.length - 1]], signal, profile);
        next.push(makeSegment("waypoint", profile, leg));
      } else {
        const services = {
          match: (points: LngLat[], radius: number, sig?: AbortSignal) => fetchMatch(points, profile, radius, sig),
          route: (points: LngLat[], sig?: AbortSignal) => fetchRoute(points, profile, sig),
        };
        const traced = await traceStroke(s.coords, 3, services, signal);
        next.push(makeSegment(s.mode, profile, traced.coords));
      }
    }
    signal.throwIfAborted();
    const joined = joinLegs(next);
    get().commit({ segments: isClosed(segments) ? closeExactly(joined) : joined });
  });
}

/* ── Whole-route changes ────────────────────────────────────────────────── */

export function undo() {
  // While something is still being routed, undo means "never mind".
  if (!cancelPending()) get().undo();
}

export function redo() {
  if (get().pending === 0) get().redo();
}

export function clearRoute() {
  cancelPending();
  const { segments, pin, mode, loopStart, set, commit, notify } = get();
  if (segments.length === 0 && !pin) return;
  commit({ segments: [], pin: null, name: "", savedId: null });
  set({ loopStart: mode === "loop" ? loopStart : null });
  notify("info", "Route cleared.", { label: "Undo", run: undo });
}

/** Leave a shared route for an empty map. Undo brings it back. */
export function startNew() {
  cancelPending();
  get().commit({ segments: [], pin: null, name: "", savedId: null });
  get().set({ view: "edit", mode: "freehand", notice: null, loopStart: null });
}

export function loadRoute(route: SharedRoute, savedId: string | null = null) {
  cancelPending();
  const { commit, set, fitTo } = get();
  commit({ segments: route.segments, pin: null, name: route.name, activity: route.activity, savedId });
  set({ view: "edit", notice: null, loopStart: routeStart(route.segments) });
  fitTo(mergedLine(route.segments));
}

/* ── Loops ──────────────────────────────────────────────────────────────── */

export function findLoops(targetM: number) {
  const start = get().loopStart;
  if (!start) return;
  const profile = profileNow();
  return enqueue(async (signal) => {
    const { set, commit, fitTo } = get();
    set({ loopProgress: { round: 0, of: 1 } });
    try {
      const found = await generateLoop({
        start,
        targetM,
        seed: randomSeed(),
        route: (coords) => fetchRoute(coords, profile, signal),
        onProgress: (round, of) => set({ loopProgress: { round, of } }),
        signal,
      });
      const options: LoopOption[] = [found, ...found.alternatives].map((l) => ({
        coords: l.geometry,
        distanceM: l.distanceM,
        errorRatio: l.errorRatio,
        retrace: l.retrace,
        climbM: null,
      }));
      const segment = makeSegment("loop", profile, options[0].coords);
      commit({ segments: [segment], pin: null, loops: { segmentId: segment.id, picked: 0, options, targetM } });
      // Snap the start to the road, unless it has been moved in the meantime.
      if (get().loopStart === start) set({ loopStart: options[0].coords[0] });
      fitTo(options.flatMap((o) => o.coords));
      void addClimbs(options);
    } finally {
      set({ loopProgress: null });
    }
  });
}

/** Climb is a reason to pick one loop over another, so work it out for each. */
async function addClimbs(options: LoopOption[]) {
  const climbs = await Promise.all(options.map((o) => fetchProfile(o.coords).then((p) => p.gain).catch(() => null)));
  const { loops, set } = get();
  if (loops?.options !== options) return;
  set({ loops: { ...loops, options: options.map((o, i) => ({ ...o, climbM: climbs[i] })) } });
}

/** Switch between the loops on offer. Not an undo step: undo goes back past the whole search. */
export function pickLoop(index: number) {
  const { set } = get();
  const loops = currentLoops(get());
  const option = loops?.options[index];
  if (!loops || !option || index === loops.picked) return;
  const segment = makeSegment("loop", get().segments[0].profile, option.coords);
  set({ segments: [segment], loops: { ...loops, picked: index, segmentId: segment.id }, hoverDist: null });
}
