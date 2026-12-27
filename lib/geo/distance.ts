import type { LngLat, Units } from "@/types";

const R = 6371008.8;
export const METERS: Record<Units, number> = { km: 1000, mi: 1609.344 };

export function haversine(a: LngLat, b: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Point reached by travelling `meters` from `origin` on initial bearing `bearingDeg` (0 = north). */
export function destination(origin: LngLat, bearingDeg: number, meters: number): LngLat {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const δ = meters / R;
  const θ = toRad(bearingDeg);
  const φ1 = toRad(origin[1]);
  const λ1 = toRad(origin[0]);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return [((toDeg(λ2) + 540) % 360) - 180, toDeg(φ2)];
}

export function bearing(a: LngLat, b: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const Δλ = toRad(b[0] - a[0]);
  const φ1 = toRad(a[1]);
  const φ2 = toRad(b[1]);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function lineLength(coords: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += haversine(coords[i - 1], coords[i]);
  return total;
}

export function formatDistance(meters: number, units: Units): string {
  const v = meters / METERS[units];
  return v >= 9.995 ? v.toFixed(1) : v.toFixed(2);
}

/** Heights: metres with kilometres, feet with miles. */
export function formatHeight(meters: number, units: Units): string {
  return units === "mi" ? `${Math.round(meters * 3.28084).toLocaleString("en")} ft` : `${Math.round(meters).toLocaleString("en")} m`;
}
