import type { LngLat, Mode, Profile, Segment } from "@/types";
import { haversine, lineLength } from "@/lib/geo/distance";
import { cumulative, dedupe, samePoint, sliceLine } from "@/lib/geo/line";

/** Pure operations on a route (an ordered list of contiguous legs). */

let counter = 0;
export function makeSegment(mode: Mode, profile: Profile, coords: LngLat[]): Segment {
  return { id: `s${Date.now().toString(36)}${(counter++).toString(36)}`, mode, profile, coords: dedupe(coords) };
}

const merged = new WeakMap<Segment[], LngLat[]>();

/** The whole route as one line. Cached per route: treat it as read-only. */
export function mergedLine(segments: Segment[]): LngLat[] {
  let line = merged.get(segments);
  if (!line) {
    line = dedupe(segments.flatMap((s) => s.coords));
    merged.set(segments, line);
  }
  return line;
}

export function totalDistance(segments: Segment[]): number {
  return lineLength(mergedLine(segments));
}

export function routeStart(segments: Segment[]): LngLat | null {
  return segments[0]?.coords[0] ?? null;
}

export function routeEnd(segments: Segment[]): LngLat | null {
  return segments.at(-1)?.coords.at(-1) ?? null;
}

export function isClosed(segments: Segment[]): boolean {
  const a = routeStart(segments);
  const b = routeEnd(segments);
  return !!a && !!b && samePoint(a, b) && totalDistance(segments) > 0;
}

/** Make each leg start exactly where the previous one ends. */
export function joinLegs(segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    if (s.coords.length < 2) continue;
    const end = routeEnd(out);
    out.push(!end || samePoint(end, s.coords[0]) ? s : { ...s, coords: [end, ...s.coords] });
  }
  return out;
}

/** The part of a route between two distances. Legs that get cut keep their shape from then on. */
export function sliceRoute(segments: Segment[], from: number, to: number): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const s of segments) {
    const len = lineLength(s.coords);
    const a = Math.max(from, at) - at;
    const b = Math.min(to, at + len) - at;
    if (b - a > 0.5) {
      const whole = a < 0.5 && b > len - 0.5;
      out.push(whole ? s : makeSegment("freehand", s.profile, sliceLine(s.coords, a, b)));
    }
    at += len;
  }
  return out;
}

/** Add a join `at` metres along without changing the line. Also gives the new anchor's index. */
export function splitRoute(segments: Segment[], at: number): [Segment[], number] {
  let from = 0;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const len = lineLength(s.coords);
    const d = at - from;
    if (d < len - 1) {
      if (d < 1) return [segments, i];
      const halves = [sliceLine(s.coords, 0, d), sliceLine(s.coords, d, len)].map((c) => makeSegment(s.mode, s.profile, c));
      return [[...segments.slice(0, i), ...joinLegs(halves), ...segments.slice(i + 1)], i + 1];
    }
    from += len;
  }
  return [segments, segments.length];
}

export type Anchor = { index: number; dist: number; coord: LngLat };

/** Draggable points: the start, each join between legs, and the end (unless it's the start again). */
export function anchorsOf(segments: Segment[]): Anchor[] {
  const start = routeStart(segments);
  if (!start) return [];
  const out: Anchor[] = [{ index: 0, dist: 0, coord: start }];
  let dist = 0;
  segments.forEach((s, i) => {
    dist += lineLength(s.coords);
    out.push({ index: i + 1, dist, coord: s.coords[s.coords.length - 1] });
  });
  return isClosed(segments) ? out.slice(0, -1) : out;
}

/** Legs that hold a shape give up only this much of it when a neighbour moves. */
export function editWindow(movedM: number): number {
  return Math.max(120, movedM * 1.5);
}

/** Distance range to re-route when the line is grabbed `at` metres along and moved by `movedM`. */
export function grabRange(segments: Segment[], at: number, movedM: number): [number, number] {
  let from = 0;
  for (const s of segments) {
    const to = from + lineLength(s.coords);
    if (at <= to || s === segments[segments.length - 1]) {
      if (s.mode === "waypoint") return [from, to];
      const w = editWindow(movedM);
      return [Math.max(from, at - w), Math.min(to, at + w)];
    }
    from = to;
  }
  return [0, 0];
}

/** How far either side of an anchor to re-route when it moves. */
export function anchorRange(segments: Segment[], index: number, movedM: number): [number, number] {
  const w = editWindow(movedM);
  let dist = 0;
  for (let i = 0; i < index; i++) dist += lineLength(segments[i].coords);
  const reach = (s: Segment | undefined) => {
    if (!s) return 0;
    const len = lineLength(s.coords);
    return s.mode === "waypoint" ? len : Math.min(len, w);
  };
  return [dist - reach(segments[index - 1]), dist + reach(segments[index])];
}

export function reverseRoute(segments: Segment[]): Segment[] {
  return segments
    .map((s) => makeSegment(s.mode, s.profile, [...s.coords].reverse()))
    .reverse();
}

/** `across`: on a closed route, the part redrawn is the one that runs over the start. */
export type Stretch = { from: number; to: number; across?: boolean };

/**
 * Does a stroke redraw part of the route? It does when both of its ends touch
 * the line (within `reachM`) and it isn't simply carrying on from the finish.
 */
export function redrawnStretch(segments: Segment[], stroke: LngLat[], reachM: number): Stretch | null {
  const line = mergedLine(segments);
  const end = routeEnd(segments);
  if (line.length < 2 || stroke.length < 2 || !end) return null;
  const closed = isClosed(segments);
  if (!closed && haversine(stroke[0], end) <= reachM) return null;
  const cum = cumulative(line);
  const froms = touches(line, cum, stroke[0], reachM);
  const tos = touches(line, cum, stroke[stroke.length - 1], reachM);
  if (!froms.length || !tos.length) return null;
  // Where the route passes the same place twice, take the pair whose length
  // best matches what was drawn. A loop can also be redrawn across its start.
  const drawn = lineLength(stroke);
  let best = null as Stretch | null;
  let bestScore = Infinity;
  for (const from of froms) {
    for (const to of tos) {
      const between = Math.abs(to - from);
      const options = closed ? [between, cum[cum.length - 1] - between] : [between];
      options.forEach((length, i) => {
        const score = Math.abs(length - drawn);
        if (length > 1 && between > 1 && score < bestScore) {
          best = { from, to, across: i === 1 };
          bestScore = score;
        }
      });
    }
  }
  return best;
}

/** Distances along the line of each separate pass within `reachM` of p. */
function touches(line: LngLat[], cum: number[], p: LngLat, reachM: number): number[] {
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110_574;
  const out: number[] = [];
  let best = Infinity;
  let bestDist = 0;
  const flush = () => {
    if (best <= reachM) out.push(bestDist);
    best = Infinity;
  };
  for (let i = 0; i < line.length - 1; i++) {
    const ax = (line[i][0] - p[0]) * kx;
    const ay = (line[i][1] - p[1]) * ky;
    const dx = (line[i + 1][0] - line[i][0]) * kx;
    const dy = (line[i + 1][1] - line[i][1]) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (d > reachM) flush();
    else if (d < best) {
      best = d;
      bestDist = cum[i] + (cum[i + 1] - cum[i]) * t;
    }
  }
  flush();
  return out;
}
