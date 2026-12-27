export type LngLat = [number, number];

export type Profile = "walking" | "cycling";

export type Activity = "walk" | "run" | "bike";

/** How the pointer behaves on the map. */
export type Mode = "freehand" | "waypoint" | "loop";

export type Units = "km" | "mi";

export type Theme = "light" | "dark";

export type Basemap = "streets" | "outdoors";

/**
 * One leg of a route. Legs are contiguous: each starts exactly where the one
 * before it ends (see `joinLegs`).
 */
export type Segment = {
  id: string;
  /** "waypoint" legs are plain shortest paths, so they can be re-routed whole.
   *  The others have a shape worth keeping when a neighbour is edited. */
  mode: Mode;
  profile: Profile;
  coords: LngLat[];
};

export const ACTIVITY_TO_PROFILE: Record<Activity, Profile> = {
  walk: "walking",
  run: "walking",
  bike: "cycling",
};

export type CameraRequest =
  | { id: number; kind: "fit"; coords: LngLat[] }
  | { id: number; kind: "fly"; center: LngLat; zoom?: number };

export type Notice = {
  id: number;
  tone: "info" | "error";
  text: string;
  action?: { label: string; run: () => void };
};
