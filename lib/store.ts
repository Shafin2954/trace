import { create } from "zustand";
import type { Activity, Basemap, CameraRequest, LngLat, Mode, Notice, Segment, Theme, Units } from "@/types";
import type { ElevationProfile } from "@/lib/geo/elevation";

export type LoopOption = {
  coords: LngLat[];
  distanceM: number;
  /** (actual − target) / target */
  errorRatio: number;
  /** Share of the loop that uses the same road twice. */
  retrace: number;
  climbM: number | null;
};

/** What undo and redo step between. */
type Snapshot = { segments: Segment[]; pin: LngLat | null } & Whole;
/** Only steps that replace the whole route touch these, so undoing a leg doesn't undo a rename. */
type Whole = { name?: string; activity?: Activity; savedId?: string | null };

type State = {
  /** False until saved preferences and any shared link have been read. */
  ready: boolean;
  /** "shared" is a read-only look at someone else's route. */
  view: "edit" | "shared";

  segments: Segment[];
  /** A first point with no route from it yet. */
  pin: LngLat | null;
  name: string;
  /** The saved route this one was opened from or saved as. */
  savedId: string | null;
  past: Snapshot[];
  future: Snapshot[];

  mode: Mode;
  activity: Activity;
  units: Units;
  theme: Theme;
  basemap: Basemap;

  /** Requests waiting or in flight. */
  pending: number;
  notice: Notice | null;
  /** The line being drawn, kept until it has been snapped to roads. */
  stroke: LngLat[];
  /** Set as a stroke turns into road, so the map can animate one into the other. */
  settle: { from: LngLat[]; to: LngLat[] } | null;
  /** Distance along the route being pointed at on the elevation profile. */
  hoverDist: number | null;
  camera: CameraRequest | null;
  here: LngLat | null;
  /** The place last searched for, until something is drawn. */
  found: LngLat | null;

  elevation: { line: LngLat[]; profile: ElevationProfile | null } | null;

  loopStart: LngLat | null;
  loopTargetM: number;
  loopProgress: { round: number; of: number } | null;
  loops: { segmentId: string; picked: number; options: LoopOption[]; targetM: number } | null;
};

type Actions = {
  set: (patch: Partial<State>) => void;
  /** Change the route as one undoable step. */
  commit: (patch: Partial<Snapshot> & Partial<Pick<State, "settle" | "loops">>) => void;
  undo: () => void;
  redo: () => void;
  fitTo: (coords: LngLat[]) => void;
  flyTo: (center: LngLat, zoom?: number) => void;
  notify: (tone: Notice["tone"], text: string, action?: Notice["action"]) => void;
};

const HISTORY = 100;
let nextId = 1;

/** What `s` holds now for everything `step` is about to change. */
const before = (s: State, step: Partial<Snapshot>): Snapshot => ({
  segments: s.segments,
  pin: s.pin,
  ...(step.name === undefined ? {} : { name: s.name }),
  ...(step.activity === undefined ? {} : { activity: s.activity }),
  ...(step.savedId === undefined ? {} : { savedId: s.savedId }),
});

export const useTrace = create<State & Actions>((set) => ({
  ready: false,
  view: "edit",
  segments: [],
  pin: null,
  name: "",
  savedId: null,
  past: [],
  future: [],
  mode: "freehand",
  activity: "run",
  units: "km",
  theme: "light",
  basemap: "streets",
  pending: 0,
  notice: null,
  stroke: [],
  settle: null,
  hoverDist: null,
  camera: null,
  here: null,
  found: null,
  elevation: null,
  loopStart: null,
  loopTargetM: 5000,
  loopProgress: null,
  loops: null,

  set: (patch) => set(patch),

  commit: (patch) =>
    set((s) => ({
      settle: null,
      hoverDist: null,
      found: null,
      ...patch,
      past: [...s.past, before(s, patch)].slice(-HISTORY),
      future: [],
    })),

  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1];
      if (!prev) return s;
      return { ...prev, past: s.past.slice(0, -1), future: [before(s, prev), ...s.future], settle: null, hoverDist: null, notice: null };
    }),

  redo: () =>
    set((s) => {
      const next = s.future[0];
      if (!next) return s;
      return { ...next, past: [...s.past, before(s, next)], future: s.future.slice(1), settle: null, hoverDist: null, notice: null };
    }),

  fitTo: (coords) => set({ camera: { id: nextId++, kind: "fit", coords } }),
  flyTo: (center, zoom) => set({ camera: { id: nextId++, kind: "fly", center, zoom } }),
  notify: (tone, text, action) => set({ notice: { id: nextId++, tone, text, action } }),
}));

/** The generated loops, while one of them is still the route on the map. */
export function currentLoops(s: Pick<State, "loops" | "segments">) {
  return s.loops && s.segments.length === 1 && s.segments[0].id === s.loops.segmentId ? s.loops : null;
}

/** What has changed since the loops on offer were found. */
export function loopsAreOld(s: Pick<State, "loops" | "segments" | "loopStart" | "loopTargetM">) {
  const loops = currentLoops(s);
  if (!loops) return { start: false, distance: false };
  const from = s.segments[0].coords[0];
  return {
    start: s.loopStart !== null && (Math.abs(from[0] - s.loopStart[0]) > 1e-5 || Math.abs(from[1] - s.loopStart[1]) > 1e-5),
    distance: Math.abs(s.loopTargetM - loops.targetM) > 1,
  };
}
