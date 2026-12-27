import type { LngLat } from "@/types";
import { haversine } from "./distance";

/** Running distance (m) at each vertex. */
export function cumulative(coords: LngLat[]): number[] {
  const out = new Array<number>(coords.length);
  if (coords.length) out[0] = 0;
  for (let i = 1; i < coords.length; i++) out[i] = out[i - 1] + haversine(coords[i - 1], coords[i]);
  return out;
}

/** Index of the last vertex at or before `dist`, leaving room for a segment after it. */
function segmentAt(cum: number[], dist: number): number {
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Point `dist` metres along the line (clamped to its ends). */
export function pointAt(coords: LngLat[], dist: number, cum = cumulative(coords)): LngLat {
  if (coords.length === 1 || dist <= 0) return coords[0];
  if (dist >= cum[cum.length - 1]) return coords[coords.length - 1];
  const i = segmentAt(cum, dist);
  const len = cum[i + 1] - cum[i];
  const t = len === 0 ? 0 : (dist - cum[i]) / len;
  const [a, b] = [coords[i], coords[i + 1]];
  // Go the short way round if the segment crosses the antimeridian.
  const dLng = ((b[0] - a[0] + 540) % 360) - 180;
  return [((a[0] + dLng * t + 540) % 360) - 180, a[1] + (b[1] - a[1]) * t];
}

/** The stretch of the line between two distances. */
export function sliceLine(coords: LngLat[], from: number, to: number, cum = cumulative(coords)): LngLat[] {
  if (coords.length < 2) return coords.slice();
  const out: LngLat[] = [pointAt(coords, from, cum)];
  for (let i = 0; i < coords.length; i++) if (cum[i] > from && cum[i] < to) out.push(coords[i]);
  out.push(pointAt(coords, to, cum));
  return dedupe(out);
}

export type Nearest = { point: LngLat; dist: number; offset: number };

/** Closest point on the line: where it is, how far along, and how far away (m). */
export function nearestOnLine(coords: LngLat[], p: LngLat, cum = cumulative(coords)): Nearest {
  let best: Nearest = { point: coords[0], dist: 0, offset: haversine(coords[0], p) };
  // Flat-earth projection around p: exact enough at the scale of a route.
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110_574;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = (coords[i][0] - p[0]) * kx;
    const ay = (coords[i][1] - p[1]) * ky;
    const dx = (coords[i + 1][0] - coords[i][0]) * kx;
    const dy = (coords[i + 1][1] - coords[i][1]) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const offset = Math.hypot(ax + dx * t, ay + dy * t);
    if (offset < best.offset) {
      best = {
        point: [
          coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
          coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
        ],
        dist: cum[i] + (cum[i + 1] - cum[i]) * t,
        offset,
      };
    }
  }
  return best;
}

/** Within about a centimetre: closer than any road data, wider than rounding error. */
export function samePoint(a: LngLat, b: LngLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
}

/** Drop consecutive repeats. */
export function dedupe(coords: LngLat[]): LngLat[] {
  return coords.filter((c, i) => i === 0 || !samePoint(c, coords[i - 1]));
}
