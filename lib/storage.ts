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
  /** Has been told that drawing over a route replaces it. */
  hinted: boolean;
};

const ROUTES = "trace.savedRoutes.v1";
const PREFS = "trace.prefs.v1";
const DRAFT = "trace.draft.v1";
const SET_ASIDE = "trace.setAside.v1";
const MINE = "trace.mine";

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

/** Returns the new route's id, or null if there was no room for it. */
export function saveRoute(name: string, hash: string, distanceM: number): string | null {
  const route: SavedRoute = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    hash,
    distanceM,
    createdAt: Date.now(),
  };
  return write(ROUTES, [route, ...listSavedRoutes()]) ? route.id : null;
}

export function updateRoute(id: string, patch: Pick<SavedRoute, "name" | "hash" | "distanceM">): boolean {
  return write(ROUTES, listSavedRoutes().map((r) => (r.id === id ? { ...r, ...patch } : r)));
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
  if (p.hinted === true) out.hinted = true;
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

/**
 * Keep the route this tab is working on; null once it's been cleared. If the
 * draft there now is another one (from an earlier visit, or another tab), it's
 * set aside rather than lost.
 */
export function writeDraft(hash: string | null) {
  const kept = read(DRAFT);
  const own = kept === null || kept === mine();
  if (hash === null) {
    if (own) remove(DRAFT);
  } else {
    if (!own && kept !== hash) write(SET_ASIDE, kept);
    write(DRAFT, hash);
  }
  claim(hash);
}


/** The last unfinished route that something else replaced. */
export function readSetAside(): string | null {
  const raw = read(SET_ASIDE);
  return typeof raw === "string" && fromHash(raw) ? raw : null;
}

export function dropSetAside() {
  remove(SET_ASIDE);
}

function remove(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage blocked: nothing was kept anyway.
  }
}

/** The route this tab is working on. It survives a reload, but other tabs don't see it. */
function mine(): string | null {
  try {
    return JSON.parse(window.sessionStorage.getItem(MINE) ?? "null");
  } catch {
    return null;
  }
}

/** Say which route is this tab's own work; null when it's only looking at someone else's. */
export function claim(hash: string | null) {
  try {
    window.sessionStorage.setItem(MINE, JSON.stringify(hash));
  } catch {
    // Storage blocked: after a reload the route opens read-only, one tap from editing.
  }
}

/** Is this the route this tab is working on? */
export const isClaimed = (hash: string) => hash === mine();

/** Was this route made here, rather than sent by someone? */
export function isMine(hash: string): boolean {
  return hash === mine() || hash === read(DRAFT);
}
