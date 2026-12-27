import type { LngLat } from "@/types";
import { lineLength } from "./distance";
import { resampleByDistance } from "./resample";
import { sampleElevations } from "./terrain";

export type ElevationPoint = { dist: number; ele: number; coord: LngLat };

export type ElevationProfile = {
  points: ElevationPoint[];
  gain: number;
  loss: number;
  min: number;
  max: number;
};

/**
 * One sample every ~20 m however long the route: samples further apart than the
 * hills are wide lose most of the climb. They're read from tiles that are
 * already downloaded, so thousands cost next to nothing.
 */
export function sampleCount(meters: number): number {
  return Math.round(Math.min(10_000, Math.max(40, meters / 20)));
}

export async function fetchProfile(line: LngLat[], signal?: AbortSignal): Promise<ElevationProfile> {
  const samples = resampleByDistance(line, sampleCount(lineLength(line)));
  const eles = await sampleElevations(samples.map((s) => s.coord), { signal });
  return buildProfile(samples, eles);
}

/** Climbs and dips smaller than this are treated as noise in the terrain data. */
const NOISE_M = 2;

export function buildProfile(samples: { coord: LngLat; dist: number }[], elevations: number[]): ElevationProfile {
  const smooth = movingAverage(aboveWater(elevations), 2);
  const points = samples.map((s, i) => ({ dist: s.dist, ele: smooth[i], coord: s.coord }));
  const { gain, loss } = gainLoss(smooth);
  return { points, gain, loss, min: Math.min(...smooth), max: Math.max(...smooth) };
}

/**
 * The terrain data includes sea and river beds, so a quayside or a bridge can
 * read as a plunge below sea level. Flatten those to the water line, unless the
 * route really is on low ground (much of the Netherlands, say).
 */
function aboveWater(ele: number[]): number[] {
  const median = [...ele].sort((a, b) => a - b)[ele.length >> 1];
  return median < 0 ? ele : ele.map((e) => Math.max(0, e));
}

/**
 * Total climb and descent with hysteresis: only count a change once it has
 * moved NOISE_M from the last turning point. (Thresholding each step instead
 * would miss a long gentle climb entirely.)
 */
export function gainLoss(ele: number[], noise = NOISE_M): { gain: number; loss: number } {
  let gain = 0;
  let loss = 0;
  let ref = ele[0] ?? 0;
  for (const e of ele) {
    if (e - ref >= noise) {
      gain += e - ref;
      ref = e;
    } else if (ref - e >= noise) {
      loss += ref - e;
      ref = e;
    }
  }
  return { gain, loss };
}

function movingAverage(v: number[], radius: number): number[] {
  return v.map((_, i) => {
    // Shrink the window evenly near the ends so they aren't dragged inwards.
    const r = Math.min(radius, i, v.length - 1 - i);
    let sum = 0;
    for (let k = i - r; k <= i + r; k++) sum += v[k];
    return sum / (2 * r + 1);
  });
}
