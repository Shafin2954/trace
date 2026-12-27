"use client";

import { useEffect, useMemo } from "react";
import type { ExpressionSpecification, GeoJSONSource, Map as MapboxMap } from "mapbox-gl";
import { useMap } from "./MapContext";
import { courseImages, DARK_INK, LIGHT_INK, markerImage, type Ink } from "./icons";
import { currentLoops, loopsAreOld, useTrace } from "@/lib/store";
import { anchorsOf, isClosed, mergedLine } from "@/lib/route/edit";
import { bearing, METERS } from "@/lib/geo/distance";
import { cumulative, pointAt } from "@/lib/geo/line";
import { resampleByDistance } from "@/lib/geo/resample";
import type { LngLat, Segment, Units } from "@/types";

export const ROUTE_LAYER = "trace-route-line";
export const LOOPS_LAYER = "trace-loops-hit";
const SETTLE_MS = 420;

const SOURCES = ["route", "loops", "stroke", "ghost", "pins", "markers", "hover", "found", "here"] as const;
type Source = (typeof SOURCES)[number];
const src = (s: Source) => `trace-${s}`;

const none: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const lineOf = (coords: LngLat[], properties = {}): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "LineString", coordinates: coords },
  properties,
});
const pointOf = (coordinates: LngLat, properties = {}): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties,
});
const collect = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features });

export function setData(map: MapboxMap, source: Source, data: GeoJSON.FeatureCollection) {
  (map.getSource(src(source)) as GeoJSONSource | undefined)?.setData(data);
}

function inkNow(): Ink {
  const { basemap, theme } = useTrace.getState();
  return basemap === "streets" && theme === "dark" ? DARK_INK : LIGHT_INK;
}

function addLayers(map: MapboxMap) {
  const ink = inkNow();
  for (const s of SOURCES) map.addSource(src(s), { type: "geojson", data: none });
  for (const [id, img] of Object.entries(courseImages(ink))) map.addImage(id, img, { pixelRatio: 2 });

  // Lines go under the map's own labels, so street names stay readable.
  // Some styles have symbols (one-way arrows, say) in among the roads, so look
  // for the labels that come after everything else.
  const layers = map.getStyle()?.layers ?? [];
  const labels = layers[layers.findLastIndex((l) => l.type !== "symbol") + 1]?.id;
  const round = { "line-cap": "round", "line-join": "round" } as const;
  // Thinner when zoomed out, where a fat line would hide the streets it follows.
  const width = (k: number): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], 9, 2.5 * k, 14, 5 * k];

  map.addLayer({ id: "trace-loops-casing", type: "line", source: src("loops"), layout: round, paint: { "line-color": ink.casing, "line-width": width(1.5), "line-opacity": 0.9 } }, labels);
  map.addLayer({ id: "trace-loops-line", type: "line", source: src("loops"), layout: round, paint: { "line-color": ink.line, "line-width": width(0.6), "line-opacity": 0.5 } }, labels);
  map.addLayer({ id: "trace-route-casing", type: "line", source: src("route"), layout: round, paint: { "line-color": ink.casing, "line-width": width(1.8) } }, labels);
  map.addLayer({ id: ROUTE_LAYER, type: "line", source: src("route"), layout: round, paint: { "line-color": ink.line, "line-width": width(1) } }, labels);
  map.addLayer({ id: "trace-ghost", type: "line", source: src("ghost"), layout: round, paint: { "line-color": ink.line, "line-width": 3, "line-dasharray": [1, 2] } });
  map.addLayer({ id: "trace-stroke", type: "line", source: src("stroke"), layout: round, paint: { "line-color": ink.line, "line-width": 4, "line-opacity": 0.75 } });
  // Easier to hit than the visible line.
  map.addLayer({ id: LOOPS_LAYER, type: "line", source: src("loops"), paint: { "line-width": 24, "line-opacity": 0 } });

  map.addLayer({
    id: "trace-arrows",
    type: "symbol",
    source: src("route"),
    minzoom: 12,
    layout: {
      "symbol-placement": "line",
      "symbol-spacing": 90,
      "icon-image": "trace-arrow",
      "icon-size": 0.8,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "icon-rotation-alignment": "map",
      "icon-keep-upright": false,
    },
  });
  map.addLayer({ id: "trace-markers", type: "symbol", source: src("markers"), layout: { "icon-image": ["get", "icon"], "icon-padding": 6 } });
  map.addLayer({
    id: "trace-points",
    type: "circle",
    source: src("pins"),
    filter: ["==", ["get", "icon"], "via"],
    paint: { "circle-radius": 6, "circle-color": ink.casing, "circle-stroke-color": ink.line, "circle-stroke-width": 2.5 },
  });
  map.addLayer({
    id: "trace-pins",
    type: "symbol",
    source: src("pins"),
    filter: ["!=", ["get", "icon"], "via"],
    layout: { "icon-image": ["get", "icon"], "icon-rotate": ["get", "turn"], "icon-allow-overlap": true, "icon-ignore-placement": true },
  });
  map.addLayer({ id: "trace-hover", type: "circle", source: src("hover"), paint: { "circle-radius": 7, "circle-color": ink.line, "circle-stroke-color": ink.casing, "circle-stroke-width": 3 } });
  map.addLayer({ id: "trace-found", type: "circle", source: src("found"), paint: { "circle-radius": 6, "circle-color": ink.text, "circle-stroke-color": ink.casing, "circle-stroke-width": 3 } });
  // Green, so it can't be taken for part of the route.
  map.addLayer({ id: "trace-here-halo", type: "circle", source: src("here"), paint: { "circle-radius": 18, "circle-color": "#0b8457", "circle-opacity": 0.2 } });
  map.addLayer({ id: "trace-here", type: "circle", source: src("here"), paint: { "circle-radius": 7, "circle-color": "#0b8457", "circle-stroke-color": "#ffffff", "circle-stroke-width": 3 } });
}

function paintRoute(map: MapboxMap, segments: Segment[], units: Units) {
  const line = mergedLine(segments);
  setData(map, "route", line.length > 1 ? collect([lineOf(line)]) : none);
  setData(map, "markers", collect(distanceMarkers(line, units).map((m) => pointOf(m.at, { icon: markerImage(map, m.label, inkNow()) }))));
}

/** Every 1, 2, 5, 10... so there are never more than about a dozen. */
function distanceMarkers(line: LngLat[], units: Units): { at: LngLat; label: string }[] {
  if (line.length < 2) return [];
  const cum = cumulative(line);
  const total = cum[cum.length - 1] / METERS[units];
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => total / s <= 12) ?? 1000;
  const out = [];
  for (let d = step; d < total - step * 0.2; d += step) out.push({ at: pointAt(line, d * METERS[units], cum), label: String(d) });
  return out;
}

function paintPins(map: MapboxMap) {
  const { segments, pin, mode, loopStart, view } = useTrace.getState();
  const features: GeoJSON.Feature[] = [];
  const anchors = anchorsOf(segments);
  const line = mergedLine(segments);
  if (anchors.length) {
    const closed = isClosed(segments);
    if (mode === "waypoint" && view === "edit") {
      for (const a of closed ? anchors.slice(1) : anchors.slice(1, -1)) features.push(pointOf(a.coord, { icon: "via", turn: 0 }));
    }
    // The start triangle points the way you set off.
    const ahead = pointAt(line, 30);
    if (!closed) features.push(pointOf(anchors[anchors.length - 1].coord, { icon: "trace-finish", turn: 0 }));
    features.push(pointOf(anchors[0].coord, { icon: closed ? "trace-home" : "trace-start", turn: bearing(line[0], ahead) }));
  } else if (pin) {
    features.push(pointOf(pin, { icon: "trace-start", turn: 0 }));
  }
  if (mode === "loop" && loopStart && !features.some((f) => near((f.geometry as GeoJSON.Point).coordinates, loopStart))) {
    features.push(pointOf(loopStart, { icon: "trace-home", turn: 0 }));
  }
  setData(map, "pins", collect(features));
}

const near = (a: number[], b: LngLat) => Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;

function paintLoops(map: MapboxMap) {
  const state = useTrace.getState();
  const loops = state.mode === "loop" ? currentLoops(state) : null;
  setData(map, "loops", loops ? collect(loops.options.flatMap((o, i) => (i === loops.picked ? [] : [lineOf(o.coords, { index: i })]))) : none);
}

function paintRest(map: MapboxMap) {
  const { stroke, here, found } = useTrace.getState();
  setData(map, "stroke", stroke.length > 1 ? collect([lineOf(stroke)]) : none);
  setData(map, "here", here ? collect([pointOf(here)]) : none);
  setData(map, "found", found ? collect([pointOf(found)]) : none);
}

/** Loops found from somewhere else step back once the start has moved. */
function paintFade(map: MapboxMap) {
  if (!map.getLayer(ROUTE_LAYER)) return;
  const state = useTrace.getState();
  const k = state.mode === "loop" && loopsAreOld(state).start ? 0.4 : 1;
  for (const [id, opacity] of [[ROUTE_LAYER, 1], ["trace-route-casing", 1], ["trace-loops-line", 0.5], ["trace-loops-casing", 0.9]] as const) {
    map.setPaintProperty(id, "line-opacity", opacity * k);
  }
}

function paintAll(map: MapboxMap) {
  const { segments, units } = useTrace.getState();
  paintRoute(map, segments, units);
  paintPins(map);
  paintLoops(map);
  paintRest(map);
  paintFade(map);
}

export default function RouteLayers() {
  const map = useMap();
  const segments = useTrace((s) => s.segments);
  const settle = useTrace((s) => s.settle);
  const units = useTrace((s) => s.units);
  const pin = useTrace((s) => s.pin);
  const mode = useTrace((s) => s.mode);
  const view = useTrace((s) => s.view);
  const loopStart = useTrace((s) => s.loopStart);
  const loops = useTrace((s) => s.loops);
  const stroke = useTrace((s) => s.stroke);
  const here = useTrace((s) => s.here);
  const found = useTrace((s) => s.found);
  const hoverDist = useTrace((s) => s.hoverDist);
  const old = useTrace((s) => s.mode === "loop" && loopsAreOld(s).start);

  // A style change (theme or basemap) drops every custom source and layer, so
  // re-add ours whenever the style reports in without them.
  useEffect(() => {
    const ensure = () => {
      if (map.getLayer("trace-here")) return; // the last layer addLayers adds
      try {
        addLayers(map);
        paintAll(map);
      } catch {
        // Style still loading; the next style event will try again.
      }
    };
    ensure();
    const events = ["style.load", "styledata", "idle"] as const;
    events.forEach((e) => map.on(e, ensure));
    return () => events.forEach((e) => map.off(e, ensure));
  }, [map]);

  // The line settles: what you drew relaxes onto the roads, then becomes the route.
  useEffect(() => {
    if (!settle || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      paintRoute(map, segments, units);
      paintPins(map);
      return;
    }
    const from = resampleByDistance(settle.from, 128).map((p) => p.coord);
    const to = resampleByDistance(settle.to, 128).map((p) => p.coord);
    const began = performance.now();
    let frame = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      cancelAnimationFrame(frame);
      paintRoute(map, segments, units);
      paintPins(map);
      paintRest(map);
    };
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / SETTLE_MS);
      const k = 1 - (1 - t) ** 3;
      if (t === 1) return finish();
      const line = from.map((p, i): LngLat => [p[0] + (to[i][0] - p[0]) * k, p[1] + (to[i][1] - p[1]) * k]);
      setData(map, "stroke", collect([lineOf(line)]));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return finish;
  }, [map, segments, settle, units]);

  useEffect(() => paintPins(map), [map, pin, mode, view, loopStart]);
  useEffect(() => paintLoops(map), [map, loops, segments, mode]);
  useEffect(() => paintRest(map), [map, stroke, here, found]);
  useEffect(() => paintFade(map), [map, old]);

  const cum = useMemo(() => cumulative(mergedLine(segments)), [segments]);
  useEffect(() => {
    const line = mergedLine(segments);
    setData(map, "hover", hoverDist !== null && line.length > 1 ? collect([pointOf(pointAt(line, hoverDist, cum))]) : none);
  }, [map, segments, cum, hoverDist]);

  return null;
}
