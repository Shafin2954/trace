import type { LngLat } from "@/types";
import { destination, haversine, lineLength } from "@/lib/geo/distance";
import { resampleByDistance } from "@/lib/geo/resample";
import { retraceRatio, trimSpurs } from "@/lib/geo/spurs";
import { mulberry32 } from "@/lib/random";
import { ServiceError } from "@/lib/mapbox/client";

/**
 * Round-trip ("loop") generation.
 *
 * We lay a slightly irregular polygon over a circle that passes through the
 * start point, route through its vertices on the real road network, then
 * rescale the circle until the routed distance lands near the target.
 *
 *              P2
 *          .-'    '-.
 *        P1    C     P3        C = start + r along `heading`
 *          '-.    .-'          vertices sit at ~r from C, jittered
 *             start
 *
 * The search runs in rounds of parallel routing calls:
 *   1. explore — the same polygon pointed three ways (120° apart), because
 *      one side of the start is often water, a park wall or a motorway;
 *   2+. refine — rescale the most promising directions toward the target
 *      (proportional step, then bracketing once we have points either side),
 *      and nudge the best heading to try neighbouring streets.
 * Each loop is scored on distance error plus how much road it retraces, and
 * the best one wins.
 */

export type RouteFn = (coords: LngLat[]) => Promise<{ geometry: LngLat[] }>;

export type LoopShape = {
  /** Bearing (deg) from the start point to the circle's centre. */
  heading: number;
  clockwise: boolean;
  /** Intermediate vertices: angle (deg) swept from the start, and radius as a fraction of r. */
  vertices: { angle: number; radius: number }[];
};

export type LoopOptions = {
  start: LngLat;
  targetM: number;
  seed: number;
  route: RouteFn;
  /** Accept a loop whose length is within this fraction of the target. */
  tolerance?: number;
  /** Rounds of parallel routing calls (the first explores, the rest refine). */
  maxRounds?: number;
  onProgress?: (round: number, maxRounds: number) => void;
  signal?: AbortSignal;
};

export type LoopResult = {
  geometry: LngLat[];
  distanceM: number;
  /** The points that were routed through: start, polygon vertices, start. */
  controlPoints: LngLat[];
  /** Routing calls made. */
  calls: number;
  /** (actual − target) / target */
  errorRatio: number;
  /** Share of the loop that runs over the same road twice. */
  retrace: number;
};

/** The best loop, plus up to two that head somewhere else. */
export type LoopSearch = LoopResult & { alternatives: LoopResult[] };

/** Typical ratio of on-road distance to the polygon's straight-line perimeter. */
export const INITIAL_TORTUOSITY = 1.3;
/** How much one unit of retrace ratio costs relative to one unit of distance error. */
const RETRACE_WEIGHT = 0.5;
/** A loop this clean (and this close to the target) ends the search early. */
const MAX_ACCEPTABLE_RETRACE = 0.2;
const EXPLORE_HEADINGS = 3;
const PROBES_PER_ROUND = 3;
/** Alternatives may miss the target by a little more than the best loop. */
const ALTERNATIVE_TOLERANCE = 0.12;
/** Two loops sharing more road than this are the same choice twice. */
const MAX_OVERLAP = 0.55;

type Sample = LoopResult & { heading: number; r: number };
type Probe = { heading: number; r: number };

export function shapeFromSeed(seed: number): LoopShape {
  const rnd = mulberry32(seed);
  const heading = rnd() * 360;
  const clockwise = rnd() < 0.5;
  const n = rnd() < 0.5 ? 3 : 4;
  const step = 360 / (n + 1);
  const vertices = Array.from({ length: n }, (_, i) => ({
    angle: (i + 1) * step + (rnd() - 0.5) * step * 0.4,
    radius: 0.85 + rnd() * 0.3,
  }));
  return { heading, clockwise, vertices };
}

/** Polygon for a given circle radius: [start, ...vertices, start]. */
export function placeLoop(start: LngLat, shape: LoopShape, radiusM: number): LngLat[] {
  const centre = destination(start, shape.heading, radiusM);
  const back = shape.heading + 180;
  const dir = shape.clockwise ? 1 : -1;
  const pts = shape.vertices.map((v) => destination(centre, back + dir * v.angle, radiusM * v.radius));
  return [start, ...pts, start];
}

/** Make sure a routed loop ends exactly where it starts. */
export function closeRing(coords: LngLat[]): LngLat[] {
  if (coords.length < 2) return coords;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) return coords;
  if (haversine(first, last) < 30) return [...coords.slice(0, -1), first];
  return [...coords, first];
}

export function loopScore(r: { errorRatio: number; retrace: number }) {
  return Math.abs(r.errorRatio) + RETRACE_WEIGHT * r.retrace;
}

export async function generateLoop(opts: LoopOptions): Promise<LoopSearch> {
  const { start, targetM, seed, route, tolerance = 0.04, maxRounds = 4, onProgress, signal } = opts;
  if (!(targetM > 0)) throw new Error("Target distance must be positive");

  // Short dead-end detours to reach a vertex are noise; long ones are kept
  // (and penalised as retrace) because sometimes that's all the map offers.
  const maxSpurM = Math.max(400, targetM * 0.2);
  const base = shapeFromSeed(seed);
  const unitPerimeter = lineLength(placeLoop(start, base, 1000)) / 1000;
  const r0 = targetM / (unitPerimeter * INITIAL_TORTUOSITY);

  const samples: Sample[] = [];
  let calls = 0;
  let lastError: unknown = null;

  const evaluate = async ({ heading, r }: Probe): Promise<Sample | null> => {
    const controlPoints = placeLoop(start, { ...base, heading }, r);
    calls++;
    try {
      const res = await route(controlPoints);
      const geometry = closeRing(trimSpurs(res.geometry, maxSpurM));
      const d = geometry.length >= 2 ? lineLength(geometry) : 0;
      if (d < 1) return null;
      return {
        heading,
        r,
        geometry,
        distanceM: d,
        controlPoints,
        calls: 0,
        errorRatio: (d - targetM) / targetM,
        retrace: retraceRatio(geometry),
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
      return null;
    }
  };

  const best = () => samples.reduce<Sample | null>((b, s) => (!b || loopScore(s) < loopScore(b) ? s : b), null);
  const accepted = (s: Sample | null) =>
    !!s && Math.abs(s.errorRatio) <= tolerance && s.retrace <= MAX_ACCEPTABLE_RETRACE;

  for (let round = 1; round <= maxRounds; round++) {
    signal?.throwIfAborted();
    onProgress?.(round, maxRounds);
    const probes = samples.length === 0 ? explore(base.heading, round, r0) : refine(samples, targetM);
    if (probes.length === 0) break;
    const results = await Promise.all(probes.map(evaluate));
    signal?.throwIfAborted();
    for (const s of results) if (s) samples.push(s);
    // If the service is down, more rounds won't help and "move the start" would be bad advice.
    if (samples.length === 0 && lastError instanceof ServiceError) throw lastError;
    if (accepted(best())) break;
  }

  const winner = best();
  if (!winner) {
    throw new Error("Couldn't find a loop from here. Try moving the start point.", { cause: lastError });
  }

  // One more round to bring the other directions explored up to length.
  let others = pickAlternatives(winner, samples);
  if (others.length < 2) {
    const probes = rescaleOthers(winner, samples, targetM).slice(0, PROBES_PER_ROUND);
    const results = await Promise.all(probes.map(evaluate));
    signal?.throwIfAborted();
    for (const s of results) if (s) samples.push(s);
    others = pickAlternatives(winner, samples);
  }

  const strip = ({ geometry, distanceM, controlPoints, errorRatio, retrace }: Sample): LoopResult => ({
    geometry,
    distanceM,
    controlPoints,
    errorRatio,
    retrace,
    calls,
  });
  return { ...strip(winner), alternatives: others.map(strip) };
}

function pickAlternatives(winner: Sample, samples: Sample[]): Sample[] {
  const picked = [winner];
  const ranked = samples
    .filter((s) => Math.abs(s.errorRatio) <= ALTERNATIVE_TOLERANCE && s.retrace <= 0.35)
    .sort((a, b) => loopScore(a) - loopScore(b));
  for (const s of ranked) {
    if (picked.length === 3) break;
    if (picked.every((p) => sharedRatio(s.geometry, p.geometry) <= MAX_OVERLAP)) picked.push(s);
  }
  return picked.slice(1);
}

/** The most promising sample of each other heading, resized to hit the target. */
function rescaleOthers(winner: Sample, samples: Sample[], targetM: number): Probe[] {
  const byHeading = new Map<number, Sample[]>();
  for (const s of samples) if (s.heading !== winner.heading) byHeading.set(s.heading, [...(byHeading.get(s.heading) ?? []), s]);
  return [...byHeading.entries()]
    .map(([heading, group]) => ({ heading, r: nextRadii(group, targetM)[0], score: Math.min(...group.map(loopScore)) }))
    .sort((a, b) => a.score - b.score);
}

/** Share of `a` that runs along roads `b` also uses. */
export function sharedRatio(a: LngLat[], b: LngLat[]): number {
  const cell = (p: LngLat) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`; // ~10 m
  const cells = new Set(resampleByDistance(b, Math.ceil(lineLength(b) / 8)).map((p) => cell(p.coord)));
  const near = (p: LngLat) => {
    for (const dx of [-1e-4, 0, 1e-4]) for (const dy of [-1e-4, 0, 1e-4]) if (cells.has(cell([p[0] + dx, p[1] + dy]))) return true;
    return false;
  };
  const points = resampleByDistance(a, Math.max(10, Math.ceil(lineLength(a) / 25)));
  return points.filter((p) => near(p.coord)).length / points.length;
}

/** Same polygon pointed several ways. Later rounds (only reached if every
 *  direction failed) offset the headings and shrink the loop a little. */
function explore(heading0: number, round: number, r0: number): Probe[] {
  const offset = (round - 1) * (360 / EXPLORE_HEADINGS / 2);
  const r = r0 * Math.pow(0.75, round - 1);
  return Array.from({ length: EXPLORE_HEADINGS }, (_, i) => ({
    heading: (heading0 + offset + (i * 360) / EXPLORE_HEADINGS) % 360,
    r,
  }));
}

/**
 * Up to three probes per round: rescale the most promising direction (twice),
 * nudge its heading to try neighbouring streets, and rescale the runner-up.
 * Real road networks are lumpy — a slightly bigger circle can tip a vertex
 * across a river — so we never bet a whole round on one direction.
 */
function refine(samples: Sample[], targetM: number): Probe[] {
  const byHeading = new Map<number, Sample[]>();
  for (const s of samples) byHeading.set(s.heading, [...(byHeading.get(s.heading) ?? []), s]);
  const ranked = [...byHeading.values()]
    .map((group) => ({ group, best: group.reduce((a, b) => (loopScore(b) < loopScore(a) ? b : a)) }))
    .sort((a, b) => loopScore(a.best) - loopScore(b.best));

  const probes: Probe[] = [];
  const angleGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  const fresh = (p: Probe) =>
    ![...samples, ...probes].some((s) => angleGap(s.heading, p.heading) < 5 && Math.abs(s.r - p.r) / s.r < 0.015);

  const rescale = (group: Sample[], max: number) => {
    let added = 0;
    for (const r of nextRadii(group, targetM)) {
      const p = { heading: group[0].heading, r };
      if (added < max && fresh(p)) {
        probes.push(p);
        added++;
      }
    }
  };
  const nudge = (best: Sample, max: number) => {
    const r = best.r * Math.min(2, Math.max(0.5, targetM / best.distanceM));
    let added = 0;
    for (const delta of [35, -35, 70, -70, 15, -15]) {
      const p = { heading: (best.heading + delta + 360) % 360, r };
      if (added < max && !samples.some((s) => angleGap(s.heading, p.heading) < 5) && fresh(p)) {
        probes.push(p);
        added++;
      }
    }
  };

  const [top, second] = ranked;
  rescale(top.group, 2);
  nudge(top.best, 1);
  if (second) rescale(second.group, 1);
  if (probes.length < PROBES_PER_ROUND) nudge(top.best, PROBES_PER_ROUND - probes.length);
  return probes.slice(0, PROBES_PER_ROUND);
}

/** Candidate radii for one heading, most promising first. */
export function nextRadii(group: { r: number; distanceM: number }[], targetM: number): number[] {
  const closest = [...group].sort((a, b) => Math.abs(a.distanceM - targetM) - Math.abs(b.distanceM - targetM))[0];
  const clamp = (r: number) => Math.min(closest.r * 2, Math.max(closest.r * 0.5, r));

  // Two samples either side of the target: interpolate between the tightest pair.
  const below = group.filter((s) => s.distanceM < targetM).sort((a, b) => b.distanceM - a.distanceM)[0];
  const above = group.filter((s) => s.distanceM > targetM).sort((a, b) => a.distanceM - b.distanceM)[0];
  if (below && above) {
    const t = (targetM - below.distanceM) / (above.distanceM - below.distanceM);
    const r = below.r + t * (above.r - below.r);
    return [clamp(r), clamp((r + closest.r) / 2)];
  }

  // All on one side: assume distance ∝ radius, plus a damped step in case
  // the network is lumpier than that.
  const ratio = targetM / closest.distanceM;
  return [clamp(closest.r * ratio), clamp(closest.r * Math.sqrt(ratio))];
}
