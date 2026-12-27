import type { LngLat } from "@/types";
import { haversine, lineLength } from "@/lib/geo/distance";
import { cumulative, dedupe, nearestOnLine, sliceLine } from "@/lib/geo/line";
import { resampleByDistance } from "@/lib/geo/resample";
import { rdpSimplify } from "@/lib/geo/sampling";
import { trimSpurs } from "@/lib/geo/spurs";
import { ServiceError, type MatchResult } from "@/lib/mapbox/client";

/**
 * Turns a hand-drawn stroke into a line on real roads.
 *
 *   1. even out the stroke: sampling follows what a hand can draw at this zoom;
 *   2. map-match it, in overlapping chunks if it's long;
 *   3. put every matched piece back together, routing across the gaps, so no
 *      part of the drawing is silently dropped;
 *   4. if matching clearly struggled (it wandered, or came back much longer
 *      than the drawing), route through the drawing's corners instead and keep
 *      whichever follows the hand better.
 */

export type StrokeServices = {
  match: (points: LngLat[], radiusM: number, signal?: AbortSignal) => Promise<MatchResult>;
  route: (points: LngLat[], signal?: AbortSignal) => Promise<{ geometry: LngLat[] }>;
};

export type TracedStroke = {
  coords: LngLat[];
  /** Length on the ground compared with the length drawn. */
  inflation: number;
  /** Mean distance (m) from the drawing to the result. */
  offset: number;
  /** False when the result doesn't resemble the drawing: worth telling the person. */
  faithful: boolean;
  /** Metres joined by a straight line because nothing leads through. */
  straightM: number;
};

export const CHUNK = 95;
export const OVERLAP = 7;
const MAX_POINTS = 360;
/** Mapbox Directions takes at most 25 coordinates. */
const MAX_GUIDES = 24;
/** Gaps shorter than this are just joined. */
const JOIN_M = 15;

export class NoRoadError extends Error {
  constructor() {
    super("No road or path near that line. Zoom in and draw again.");
  }
}

export async function traceStroke(
  raw: LngLat[],
  metersPerPixel: number,
  { match, route }: StrokeServices,
  signal?: AbortSignal,
): Promise<TracedStroke> {
  const points = evenOut(raw, metersPerPixel);
  const drawn = lineLength(points);
  const radius = Math.round(Math.min(50, Math.max(15, metersPerPixel * 5)));

  let coords: LngLat[] = [];
  let straightM = 0;
  let confidence = 0;
  let outage: ServiceError | null = null;
  try {
    const chunks = chunkWithOverlap(points, CHUNK, OVERLAP);
    const results = await Promise.all(chunks.map((c) => match(c.points, radius, signal)));
    const pieces = assemble(chunks, results);
    const total = pieces.reduce((n, p) => n + lineLength(p.coords), 0);
    confidence = total > 0 ? pieces.reduce((n, p) => n + p.confidence * lineLength(p.coords), 0) / total : 0;
    ({ coords, straightM } = await bridge(pieces, points, route, signal));
    // A wobble at a corner can match a few steps up a side street and back.
    // Out-and-backs that were meant are longer than this on screen.
    coords = trimSpurs(coords, Math.max(100, metersPerPixel * 32));
  } catch (err) {
    if (signal?.aborted) throw err;
    if (err instanceof ServiceError) outage = err;
  }

  let best = coords.length >= 2 ? { ...judge(coords, points, drawn, metersPerPixel), straightM } : null;
  if (!best || !best.faithful || confidence < 0.2) {
    const guided = await guidedRoute(points, metersPerPixel, route, signal).catch((err) => {
      if (signal?.aborted) throw err;
      if (err instanceof ServiceError) outage = err;
      return [];
    });
    const other = guided.length >= 2 ? judge(guided, points, drawn, metersPerPixel) : null;
    if (other && (!best || badness(other, metersPerPixel) < badness(best, metersPerPixel))) best = other;
  }
  // Don't blame the drawing when the service is what failed.
  if (!best) throw outage ?? new NoRoadError();
  return best;
}

/** Smooths hand wobble and spaces points evenly, about a fingertip apart on screen. */
export function evenOut(raw: LngLat[], metersPerPixel: number): LngLat[] {
  const length = lineLength(raw);
  const fine = resampleByDistance(raw, Math.min(1500, Math.max(3, Math.ceil(length / Math.max(3, metersPerPixel * 3))))).map(
    (p) => p.coord,
  );
  const smooth = fine.map((p, i) => {
    const r = Math.min(2, i, fine.length - 1 - i);
    if (r === 0) return p;
    const win = fine.slice(i - r, i + r + 1);
    return [win.reduce((n, q) => n + q[0], 0) / win.length, win.reduce((n, q) => n + q[1], 0) / win.length] as LngLat;
  });
  const spacing = Math.max(20, metersPerPixel * 10, length / (MAX_POINTS - 1));
  return resampleByDistance(smooth, Math.max(2, Math.round(lineLength(smooth) / spacing) + 1)).map((p) => p.coord);
}

export type Chunk = { from: number; points: LngLat[] };

export function chunkWithOverlap(points: LngLat[], size: number, overlap: number): Chunk[] {
  const out: Chunk[] = [];
  for (let from = 0; ; from += size - overlap) {
    out.push({ from, points: points.slice(from, from + size) });
    if (from + size >= points.length) return out;
  }
}

/** A matched stretch and the input points (inclusive) it accounts for. */
export type Piece = { coords: LngLat[]; confidence: number; first: number; last: number };

/**
 * Pieces from every chunk, in drawing order. Neighbouring chunks both match the
 * overlap, so they're cut where they put the same input point; counting output
 * vertices instead would cut in the wrong place, since matched geometry has its
 * own vertices.
 */
export function assemble(chunks: Chunk[], results: MatchResult[]): Piece[] {
  const out: Piece[] = [];
  chunks.forEach((chunk, c) => {
    const snapped = new Map<number, LngLat>();
    const pieces: Piece[] = results[c].pieces.map((p) => ({ ...p, first: Infinity, last: -Infinity }));
    results[c].points.forEach((pt, i) => {
      if (!pt || !pieces[pt.piece]) return;
      const at = chunk.from + i;
      snapped.set(at, pt.at);
      pieces[pt.piece].first = Math.min(pieces[pt.piece].first, at);
      pieces[pt.piece].last = Math.max(pieces[pt.piece].last, at);
    });
    for (const piece of pieces) {
      if (piece.coords.length < 2 || piece.first > piece.last) continue;
      const prev = out[out.length - 1];
      if (prev && piece.first <= prev.last) {
        // Cut both at a shared input point near the middle of the overlap.
        const mid = Math.round((Math.max(piece.first, prev.first) + Math.min(prev.last, piece.last)) / 2);
        const shared = [...snapped.keys()]
          .filter((k) => k >= piece.first && k <= prev.last)
          .sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
        if (shared !== undefined) {
          const at = snapped.get(shared)!;
          prev.coords = cutNearEnd(prev.coords, at);
          piece.coords = cutNearEnd([...piece.coords].reverse(), at).reverse();
          prev.last = shared;
          piece.first = shared;
        }
      }
      out.push(piece);
    }
  });
  return out.filter((p) => p.coords.length >= 2);
}

/** Shorten a line to end at p, looking for p only in its last part so an earlier pass isn't matched. */
function cutNearEnd(coords: LngLat[], p: LngLat): LngLat[] {
  const cum = cumulative(coords);
  const total = cum[cum.length - 1];
  for (const share of [0.15, 0.4, 1]) {
    const from = total * (1 - share);
    const tail = sliceLine(coords, from, total, cum);
    const hit = nearestOnLine(tail, p);
    if (hit.offset < 20) return sliceLine(coords, 0, from + hit.dist, cum);
  }
  return coords;
}

/** Join the pieces, routing through the drawing wherever nothing matched. */
async function bridge(
  pieces: Piece[],
  points: LngLat[],
  route: StrokeServices["route"],
  signal?: AbortSignal,
): Promise<{ coords: LngLat[]; straightM: number }> {
  if (pieces.length === 0) return { coords: [], straightM: 0 };
  let straightM = 0;
  const gap = async (a: LngLat, b: LngLat, from: number, to: number, slackM: number): Promise<LngLat[]> => {
    if (haversine(a, b) <= slackM) return [a, b];
    const via = guides(points.slice(Math.max(0, from), Math.max(0, to)), 8);
    try {
      const { geometry } = await route([a, ...via, b], signal);
      return [a, ...trimSpurs(geometry, 400), b];
    } catch (err) {
      if (signal?.aborted || err instanceof ServiceError) throw err;
      return [a, b];
    }
  };
  const last = points.length - 1;
  const first = pieces[0];
  const final = pieces[pieces.length - 1];
  const joins = await Promise.all([
    first.first > 1 ? gap(points[0], first.coords[0], 1, first.first, 60) : [],
    ...pieces.slice(1).map((p, i) => gap(pieces[i].coords.at(-1)!, p.coords[0], pieces[i].last + 1, p.first, JOIN_M)),
    final.last < last - 1 ? gap(final.coords.at(-1)!, points[last], final.last + 1, last, 60) : [],
  ]);
  // A short unmatched lead-in or tail is a hand overshooting the road, not a place to go.
  const lead = joins[0].length > 2 ? joins[0].slice(1) : [];
  const tail = joins[pieces.length].length > 2 ? joins[pieces.length].slice(0, -1) : [];
  for (const j of joins.slice(1, -1)) if (j.length === 2) straightM += haversine(j[0], j[1]);
  return {
    coords: dedupe([...lead, ...pieces.flatMap((p, i) => (i === 0 ? p.coords : [...joins[i], ...p.coords])), ...tail]),
    straightM,
  };
}

async function guidedRoute(
  points: LngLat[],
  metersPerPixel: number,
  route: StrokeServices["route"],
  signal?: AbortSignal,
): Promise<LngLat[]> {
  const { geometry } = await route(guides(points, MAX_GUIDES, metersPerPixel * 8), signal);
  return trimSpurs(geometry, Math.max(400, metersPerPixel * 60));
}

/** The corners that define a stroke's shape: at most `max` of them. */
export function guides(points: LngLat[], max: number, toleranceM = 40): LngLat[] {
  if (points.length <= 2) return points.slice();
  let tolerance = toleranceM / 111_320;
  let out = rdpSimplify(points, tolerance);
  while (out.length > max) {
    tolerance *= 1.5;
    out = rdpSimplify(points, tolerance);
  }
  return out;
}

function judge(coords: LngLat[], points: LngLat[], drawn: number, metersPerPixel: number): TracedStroke {
  const cum = cumulative(coords);
  const offset = points.reduce((n, p) => n + nearestOnLine(coords, p, cum).offset, 0) / points.length;
  const inflation = drawn > 0 ? cum[cum.length - 1] / drawn : 1;
  const faithful = inflation < 1.5 && inflation > 0.6 && offset < Math.max(40, metersPerPixel * 14);
  return { coords, inflation, offset, faithful, straightM: 0 };
}

function badness(t: TracedStroke, metersPerPixel: number): number {
  return Math.abs(Math.log(Math.max(0.01, t.inflation))) + t.offset / Math.max(80, metersPerPixel * 25);
}
