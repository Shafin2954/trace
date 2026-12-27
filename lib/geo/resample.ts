import type { LngLat } from "@/types";
import { cumulative, pointAt } from "./line";

/** `n` points spaced evenly by distance, each with its distance (m) from the start. */
export function resampleByDistance(coords: LngLat[], n: number): { coord: LngLat; dist: number }[] {
  if (coords.length === 0) return [];
  const cum = cumulative(coords);
  const total = cum[cum.length - 1];
  if (total === 0) return [{ coord: coords[0], dist: 0 }];
  const count = Math.max(2, n);
  return Array.from({ length: count }, (_, k) => {
    const dist = (total * k) / (count - 1);
    return { coord: pointAt(coords, dist, cum), dist };
  });
}
