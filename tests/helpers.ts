import type { LngLat, Mode } from "@/types";
import { makeSegment } from "@/lib/route/edit";
import { useTrace } from "@/lib/store";

/** Metres east and north of a fixed origin on the equator, where degrees are square. */
export const at = (x: number, y: number): LngLat => [x / 111_195, y / 111_195];

export const line = (...pts: [number, number][]) => pts.map(([x, y]) => at(x, y));

export const seg = (mode: Mode, ...pts: [number, number][]) => makeSegment(mode, "walking", line(...pts));

export function resetStore() {
  useTrace.setState(useTrace.getInitialState(), true);
}

/** Straight-line "roads" with a vertex every `step` metres. */
export function densify(coords: LngLat[], stepM = 25): LngLat[] {
  const out: LngLat[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    const n = Math.max(1, Math.round((Math.hypot(b[0] - a[0], b[1] - a[1]) * 111_195) / stepM));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}
