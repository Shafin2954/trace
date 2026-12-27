import type { LngLat, Profile } from "@/types";

/** Browser-side wrappers around our own /api routes. */

export type RouteResponse = { geometry: LngLat[] };

export type MatchResult = {
  pieces: { coords: LngLat[]; confidence: number }[];
  /** For each input point: the piece it belongs to and where it snapped, or null. */
  points: ({ piece: number; at: LngLat } | null)[];
};

export type Place = { id: string; name: string; detail: string; center: LngLat };

/** The service itself failed, as opposed to "there's no route here" (404). */
export class ServiceError extends Error {}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new ServiceError("Can't reach the network. Check your connection and try again.", { cause: err });
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    const message = body?.error ?? "Something went wrong. Try again.";
    throw res.status === 404 ? new Error(message) : new ServiceError(message);
  }
  return res.json() as Promise<T>;
}

const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
  call<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });

export function fetchRoute(coordinates: LngLat[], profile: Profile, signal?: AbortSignal) {
  return post<RouteResponse>("/api/route", { coordinates, profile }, signal);
}

export function fetchMatch(coordinates: LngLat[], profile: Profile, radius: number, signal?: AbortSignal) {
  return post<MatchResult>("/api/match", { coordinates, profile, radius }, signal);
}

export async function searchPlaces(q: string, near: LngLat | null, signal?: AbortSignal): Promise<Place[]> {
  const params = new URLSearchParams({ q });
  if (near) params.set("near", near.map((n) => n.toFixed(2)).join(","));
  return (await call<{ places: Place[] }>(`/api/search?${params}`, { signal })).places;
}
