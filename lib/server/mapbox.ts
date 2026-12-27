import type { LngLat, Profile } from "@/types";

/** Shared by the /api routes: input checks, and calls to Mapbox with a timeout. */

const TOKEN = process.env.MAPBOX_TOKEN || process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
const TIMEOUT_MS = 12_000;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function handler(fn: (req: Request) => Promise<unknown>) {
  return async (req: Request) => {
    try {
      // These routes spend the site's Mapbox quota: don't lend them to other sites.
      const site = req.headers.get("sec-fetch-site");
      if (site && site !== "same-origin") throw new ApiError(403, "Not available from other sites.");
      return Response.json(await fn(req), { headers: { "cache-control": "no-store" } });
    } catch (err) {
      if (err instanceof ApiError) return Response.json({ error: err.message }, { status: err.status });
      console.error(err);
      return Response.json({ error: "Something went wrong. Try again." }, { status: 500 });
    }
  };
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError(400, "Expected a JSON object.");
  return body as Record<string, unknown>;
}

export function parseCoordinates(value: unknown, max: number): LngLat[] {
  if (!Array.isArray(value) || value.length < 2) throw new ApiError(400, "Need at least two points.");
  if (value.length > max) throw new ApiError(400, `At most ${max} points.`);
  return value.map((c) => {
    if (!isLngLat(c)) throw new ApiError(400, "Points must be [longitude, latitude].");
    return [c[0], c[1]];
  });
}

export function isLngLat(c: unknown): c is LngLat {
  return (
    Array.isArray(c) &&
    c.length === 2 &&
    c.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    Math.abs(c[0]) <= 180 &&
    Math.abs(c[1]) <= 90
  );
}

export function parseProfile(value: unknown): Profile {
  if (value === "walking" || value === "cycling") return value;
  throw new ApiError(400, "Unknown profile.");
}

export const joinCoords = (coords: LngLat[]) => coords.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(";");

/** GET from Mapbox. Returns null for "nothing found here", throws for real failures. */
export async function mapbox<T>(path: string, params: Record<string, string>): Promise<T | null> {
  if (!TOKEN) throw new ApiError(500, "The Mapbox token isn't configured.");
  const query = new URLSearchParams({ ...params, access_token: TOKEN });
  let res: Response;
  try {
    res = await fetch(`https://api.mapbox.com/${path}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ApiError(504, "Routing is taking too long. Try again.");
  }
  // NoRoute, NoSegment and NoMatch arrive as 404/422, or as 200 with a code.
  if (res.status === 404 || res.status === 422) return null;
  if (res.status === 429) throw new ApiError(429, "Too many requests right now. Wait a moment and try again.");
  if (!res.ok) throw new ApiError(502, "The routing service had a problem. Try again.");
  return (await res.json()) as T;
}
