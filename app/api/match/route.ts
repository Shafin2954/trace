import type { LngLat } from "@/types";
import type { MatchResult } from "@/lib/mapbox/client";
import { handler, joinCoords, mapbox, parseCoordinates, parseProfile, readBody } from "@/lib/server/mapbox";

type Matching = {
  matchings?: { confidence: number; geometry: { coordinates: LngLat[] } }[];
  tracepoints?: ({ matchings_index: number; location: LngLat } | null)[];
};

/** Snap a drawn line to roads and paths. Returns every matched piece, not just the first. */
export const POST = handler(async (req): Promise<MatchResult> => {
  const body = await readBody(req);
  const coordinates = parseCoordinates(body.coordinates, 100);
  const profile = parseProfile(body.profile);
  const radius = typeof body.radius === "number" ? Math.round(Math.min(50, Math.max(5, body.radius))) : 25;
  const data = await mapbox<Matching>(`matching/v5/mapbox/${profile}/${joinCoords(coordinates)}`, {
    geometries: "geojson",
    overview: "full",
    tidy: "true",
    radiuses: coordinates.map(() => radius).join(";"),
  });
  return {
    pieces: (data?.matchings ?? []).map((m) => ({ coords: m.geometry.coordinates, confidence: m.confidence })),
    points: (data?.tracepoints ?? []).map((t) => (t ? { piece: t.matchings_index, at: t.location } : null)),
  };
});
