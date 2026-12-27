import type { Activity, LngLat, Mode, Profile, Segment } from "@/types";
import { ACTIVITY_TO_PROFILE } from "@/types";
import { joinLegs, makeSegment } from "@/lib/route/edit";
import { decodePolyline, encodePolyline } from "./polyline";
import { rdpSimplify } from "./sampling";

/**
 * A route packed into a URL hash. It carries the route and its name, but not
 * the sender's units or theme: those belong to whoever opens it.
 */
export type SharedRoute = { segments: Segment[]; activity: Activity; name: string };

type Leg = { m: "w" | "f" | "l"; pr?: string; e: string };
/** v1 links also have units, theme and distances, which are ignored. */
type Payload = { v: 1 | 2; a: Activity; n?: string; s: Leg[] };

const MODES: Record<string, Mode> = { w: "waypoint", f: "freehand", l: "loop" };
const CODES: Record<Mode, Leg["m"]> = { waypoint: "w", freehand: "f", loop: "l" };
export const MAX_NAME = 80;
const MAX_HASH = 400_000;
const MAX_LEGS = 1000;
const MAX_VERTICES = 60_000;
/** ~1.5 m: invisible on the map, and it roughly halves the link. */
const SIMPLIFY_DEG = 1.5e-5;

export function toHash(segments: Segment[], activity: Activity, name = ""): string {
  const payload: Payload = {
    v: 2,
    a: activity,
    ...(name ? { n: name } : {}),
    s: segments.map((seg) => ({
      m: CODES[seg.mode],
      ...(seg.profile === ACTIVITY_TO_PROFILE[activity] ? {} : { pr: seg.profile }),
      e: encodePolyline(rdpSimplify(seg.coords, SIMPLIFY_DEG)),
    })),
  };
  return base64UrlEncode(JSON.stringify(payload));
}

/** Decode a link. Anyone can write one, so everything is checked; null means it isn't usable. */
export function fromHash(hash: string): SharedRoute | null {
  if (!hash || hash.length > MAX_HASH) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(hash)) as Payload;
    if (payload?.v !== 1 && payload?.v !== 2) return null;
    if (!Array.isArray(payload.s) || payload.s.length === 0 || payload.s.length > MAX_LEGS) return null;
    const activity: Activity = Object.hasOwn(ACTIVITY_TO_PROFILE, payload.a) ? payload.a : "walk";
    let vertices = 0;
    const segments: Segment[] = [];
    for (const leg of payload.s) {
      const coords = decodePolyline(String(leg.e));
      vertices += coords.length;
      if (vertices > MAX_VERTICES || !coords.every(inRange)) return null;
      const profile: Profile =
        leg.pr === "walking" || leg.pr === "cycling" ? leg.pr : ACTIVITY_TO_PROFILE[activity];
      const mode = Object.hasOwn(MODES, leg.m) ? MODES[leg.m] : "waypoint";
      segments.push(makeSegment(mode, profile, coords));
    }
    const joined = joinLegs(segments);
    if (joined.length === 0) return null;
    const name = typeof payload.n === "string" ? cleanName(payload.n) : "";
    return { segments: joined, activity, name };
  } catch {
    return null;
  }
}

function cleanName(name: string): string {
  return name.replace(/\p{Cc}/gu, " ").trim().slice(0, MAX_NAME);
}

function inRange([lng, lat]: LngLat): boolean {
  return Math.abs(lng) <= 180 && Math.abs(lat) <= 85.06; // the latitudes a web map can show
}

function base64UrlEncode(s: string): string {
  let bin = "";
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
