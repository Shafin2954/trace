import type { LngLat } from "@/types";
import type { Place } from "@/lib/mapbox/client";
import { ApiError, handler, isLngLat, mapbox } from "@/lib/server/mapbox";

type Geocoding = {
  features?: {
    id?: string;
    geometry: { coordinates: LngLat };
    properties: { mapbox_id?: string; name?: string; place_formatted?: string };
  }[];
};

/** Find a place by name or address. */
export const GET = handler(async (req): Promise<{ places: Place[] }> => {
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 120) throw new ApiError(400, "Type at least two letters.");
  const near = searchParams.get("near")?.split(",").map(Number);
  const data = await mapbox<Geocoding>("search/geocode/v6/forward", {
    q,
    limit: "5",
    autocomplete: "true",
    ...(isLngLat(near) ? { proximity: near.join(",") } : {}),
  });
  return {
    places: (data?.features ?? []).map((f, i) => ({
      id: f.properties.mapbox_id ?? f.id ?? String(i),
      name: f.properties.name ?? "Unnamed place",
      detail: f.properties.place_formatted ?? "",
      center: f.geometry.coordinates,
    })),
  };
});
