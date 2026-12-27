import type { LngLat } from "@/types";
import { ApiError, handler, joinCoords, mapbox, parseCoordinates, parseProfile, readBody } from "@/lib/server/mapbox";

type Directions = { routes?: { geometry: { coordinates: LngLat[] } }[] };

/** Follow roads and paths through up to 25 points. */
export const POST = handler(async (req) => {
  const body = await readBody(req);
  const coordinates = parseCoordinates(body.coordinates, 25);
  const profile = parseProfile(body.profile);
  const data = await mapbox<Directions>(`directions/v5/mapbox/${profile}/${joinCoords(coordinates)}`, {
    geometries: "geojson",
    overview: "full",
  });
  const geometry = data?.routes?.[0]?.geometry.coordinates;
  if (!geometry) throw new ApiError(404, "No way through on roads or paths. Try a point nearer a road.");
  return { geometry };
});
