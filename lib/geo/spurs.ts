import type { LngLat } from "@/types";
import { haversine, lineLength } from "./distance";

/**
 * Removes out-and-back "spurs" from a routed polyline.
 *
 * When a router is asked to pass through a waypoint that sits on a dead end
 * (or on the far side of a road), it walks in, turns around, and walks back
 * out along the same vertices: …A, B, W, B, A… Nobody wants to run that, so
 * whenever the path immediately doubles back on itself we find how far the
 * reversal goes and cut the whole spur out.
 *
 * Spurs longer than `maxSpurM` (out + back) are kept: on sparse rural networks
 * a long out-and-back can be the only way to reach the distance, and it is the
 * loop generator's job to weigh that against other candidates.
 *
 * Only *immediate* reversals are cut, so a lollipop-shaped loop (leave home
 * along a street, loop, come back the same street) is preserved.
 */
export function trimSpurs(coords: LngLat[], maxSpurM = Infinity, toleranceM = 3): LngLat[] {
  const pts: LngLat[] = [];
  for (const p of coords) {
    if (pts.length && haversine(pts[pts.length - 1], p) < 0.5) continue;
    pts.push(p);
  }

  const near = (a: LngLat, b: LngLat) => haversine(a, b) <= toleranceM;
  const out: LngLat[] = [];
  let i = 0;
  while (i < pts.length) {
    out.push(pts[i]);
    const top = out.length - 1;
    // Does the path turn round at pts[i]? Count how many steps the way back
    // retraces the way in.
    let m = 0;
    while (i + m + 1 < pts.length && top - m - 1 >= 0 && near(pts[i + m + 1], out[top - m - 1])) m++;
    if (m > 0 && 2 * lineLength(out.slice(top - m)) <= maxSpurM) {
      // Keep out[top - m] (where the spur leaves the route); skip to the
      // matching point on the way back.
      out.length = top - m + 1;
      i += m + 1;
      continue;
    }
    i++;
  }
  return out;
}

/**
 * Fraction of a route's length that runs over a stretch of road it uses more
 * than once (in either direction). 0 = a clean loop, ~1 = a pure out-and-back.
 */
export function retraceRatio(coords: LngLat[]): number {
  const key = (p: LngLat) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const edgeKey = (a: LngLat, b: LngLat) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const counts = new Map<string, number>();
  for (let i = 1; i < coords.length; i++) {
    const k = edgeKey(coords[i - 1], coords[i]);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let total = 0;
  let repeated = 0;
  for (let i = 1; i < coords.length; i++) {
    const len = haversine(coords[i - 1], coords[i]);
    total += len;
    if ((counts.get(edgeKey(coords[i - 1], coords[i])) ?? 0) > 1) repeated += len;
  }
  return total > 0 ? repeated / total : 0;
}
