import type { Activity, Basemap, LngLat, Theme, Units } from "@/types";
import { fromHash } from "@/lib/geo/hash";

/** Everything Trace keeps lives in this browser's localStorage. */

export type SavedRoute = {
  id: string;
  name: string;
  hash: string;
  distanceM: number;
  createdAt: number;
};

export type Prefs = {
  units: Units;
  theme: Theme;
  basemap: Basemap;
  activity: Activity;
  view: { center: LngLat; zoom: number };
};

const ROUTES = "trace.savedRoutes.v1";
const PREFS = "trace.prefs.v1";
const DRAFT = "trace.draft.v1";

function read(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

/** False when storage is full or blocked. */
function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function listSavedRoutes(): SavedRoute[] {
  const raw = read(ROUTES);
  if (!Array.isArray(raw)) return [];
  return raw.filter(isSavedRoute).sort((a, b) => b.createdAt - a.createdAt);
}

function isSavedRoute(r: unknown): r is SavedRoute {
  if (!r || typeof r !== "object") return false;
  const x = r as Record<string, unknown>;
  return (
    typeof x.id === "string" &&
    typeof x.name === "string" &&
    typeof x.hash === "string" &&
    Number.isFinite(x.distanceM) &&
    Number.isFinite(x.createdAt)
  );
}

export function saveRoute(name: string, hash: string, distanceM: number): boolean {
  const route: SavedRoute = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    hash,
    distanceM,
    createdAt: Date.now(),
  };
  return write(ROUTES, [route, ...listSavedRoutes()]);
}

/** Put a deleted route back. */
export function restoreRoute(route: SavedRoute): boolean {
  return write(ROUTES, [route, ...listSavedRoutes().filter((r) => r.id !== route.id)]);
}

export function deleteRoute(id: string): boolean {
  return write(ROUTES, listSavedRoutes().filter((r) => r.id !== id));
}

export function readPrefs(): Partial<Prefs> {
  const raw = read(PREFS);
  if (!raw || typeof raw !== "object") return {};
  const p = raw as Record<string, unknown>;
  const out: Partial<Prefs> = {};
  if (p.units === "km" || p.units === "mi") out.units = p.units;
  if (p.theme === "light" || p.theme === "dark") out.theme = p.theme;
  if (p.basemap === "streets" || p.basemap === "outdoors") out.basemap = p.basemap;
  if (p.activity === "walk" || p.activity === "run" || p.activity === "bike") out.activity = p.activity;
  const v = p.view as Prefs["view"] | undefined;
  if (
    Array.isArray(v?.center) &&
    Number.isFinite(v.zoom) &&
    Math.abs(v.center[0]) <= 180 &&
    Math.abs(v.center[1]) <= 85
  ) {
    out.view = { center: [v.center[0], v.center[1]], zoom: v.zoom };
  }
  return out;
}

export function writePrefs(patch: Partial<Prefs>) {
  write(PREFS, { ...readPrefs(), ...patch });
}

/** The route being worked on, so closing the tab doesn't lose it. */
export function readDraft(): string | null {
  const raw = read(DRAFT);
  return typeof raw === "string" && fromHash(raw) ? raw : null;
}

export function writeDraft(hash: string | null) {
  if (hash) write(DRAFT, hash);
  else {
    try {
      window.localStorage.removeItem(DRAFT);
    } catch {
      // Storage blocked: nothing was kept anyway.
    }
  }
}
