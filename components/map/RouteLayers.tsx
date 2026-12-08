"use client";

import { useEffect } from "react";
import { useMap } from "./MapContext";
import { useTrace, mergedLine, firstSnappedPoint, lastSnappedPoint } from "@/lib/store";
import type { LngLat } from "@/types";

const RAW_SRC = "trace-raw";
const SNAP_SRC = "trace-snap";
const PIN_SRC = "trace-pins";
const HOVER_SRC = "trace-hover";
const LOOP_SRC = "trace-loop-start";
const ARROW_IMG = "trace-arrow";

/** A small chevron (pointing east, as line-placed symbols expect) drawn once per style. */
function arrowImage(): ImageData {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(12, 9);
  ctx.lineTo(20, 16);
  ctx.lineTo(12, 23);
  ctx.strokeStyle = "#0e3a44";
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 3.5;
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

function emptyLine() {
  return {
    type: "Feature" as const,
    geometry: { type: "LineString" as const, coordinates: [] as LngLat[] },
    properties: {},
  };
}
function emptyPoints() {
  return { type: "FeatureCollection" as const, features: [] as GeoJSON.Feature[] };
}

function addLayers(map: mapboxgl.Map) {
  if (!map.getSource(RAW_SRC)) {
    map.addSource(RAW_SRC, { type: "geojson", data: emptyLine() });
  }
  if (!map.getSource(SNAP_SRC)) {
    map.addSource(SNAP_SRC, { type: "geojson", data: emptyLine() });
  }
  if (!map.getSource(PIN_SRC)) {
    map.addSource(PIN_SRC, { type: "geojson", data: emptyPoints() });
  }
  if (!map.getSource(HOVER_SRC)) {
    map.addSource(HOVER_SRC, { type: "geojson", data: emptyPoints() });
  }
  if (!map.getSource(LOOP_SRC)) {
    map.addSource(LOOP_SRC, { type: "geojson", data: emptyPoints() });
  }
  if (!map.hasImage(ARROW_IMG)) {
    map.addImage(ARROW_IMG, arrowImage(), { pixelRatio: 2 });
  }
  if (!map.getLayer("snap-casing")) {
    map.addLayer({
      id: "snap-casing",
      type: "line",
      source: SNAP_SRC,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#1d1d1f", "line-width": 7, "line-opacity": 0.9 },
    });
  }
  if (!map.getLayer("snap-line")) {
    map.addLayer({
      id: "snap-line",
      type: "line",
      source: SNAP_SRC,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#22d3ee", "line-width": 4 },
    });
  }
  if (!map.getLayer("snap-arrows")) {
    map.addLayer({
      id: "snap-arrows",
      type: "symbol",
      source: SNAP_SRC,
      layout: {
        "symbol-placement": "line",
        "symbol-spacing": 110,
        "icon-image": ARROW_IMG,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-rotation-alignment": "map",
        "icon-keep-upright": false,
      },
    });
  }
  if (!map.getLayer("raw-line")) {
    map.addLayer({
      id: "raw-line",
      type: "line",
      source: RAW_SRC,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#22d3ee",
        "line-width": 3,
        "line-opacity": 0.65,
        "line-dasharray": [1.5, 1.5],
      },
    });
  }
  if (!map.getLayer("loop-start-ring")) {
    map.addLayer({
      id: "loop-start-ring",
      type: "circle",
      source: LOOP_SRC,
      paint: {
        "circle-radius": 16,
        "circle-color": "#22d3ee",
        "circle-opacity": 0.18,
        "circle-stroke-color": "#06b6d4",
        "circle-stroke-width": 2,
      },
    });
  }
  if (!map.getLayer("pin-outer")) {
    map.addLayer({
      id: "pin-outer",
      type: "circle",
      source: PIN_SRC,
      paint: {
        "circle-radius": 9,
        "circle-color": "#fff",
        "circle-stroke-color": "#1d1d1f",
        "circle-stroke-width": 2,
      },
    });
  }
  if (!map.getLayer("pin-inner")) {
    map.addLayer({
      id: "pin-inner",
      type: "circle",
      source: PIN_SRC,
      paint: {
        "circle-radius": 4,
        "circle-color": ["case", ["==", ["get", "kind"], "start"], "#16a34a", ["==", ["get", "kind"], "end"], "#dc2626", "#1d1d1f"],
      },
    });
  }
  if (!map.getLayer("hover-halo")) {
    map.addLayer({
      id: "hover-halo",
      type: "circle",
      source: HOVER_SRC,
      paint: {
        "circle-radius": 11,
        "circle-color": "#22d3ee",
        "circle-opacity": 0.25,
      },
    });
  }
  if (!map.getLayer("hover-dot")) {
    map.addLayer({
      id: "hover-dot",
      type: "circle",
      source: HOVER_SRC,
      paint: {
        "circle-radius": 5,
        "circle-color": "#22d3ee",
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    });
  }
}

/** Push the store's current route, pins and loop anchor into the map sources. */
function paint(map: mapboxgl.Map) {
  const { segments, mode, loopStart } = useTrace.getState();
  const snapSrc = map.getSource(SNAP_SRC) as mapboxgl.GeoJSONSource | undefined;
  if (snapSrc) {
    snapSrc.setData({
      type: "Feature",
      geometry: { type: "LineString", coordinates: mergedLine(segments) },
      properties: {},
    });
  }
  const pinSrc = map.getSource(PIN_SRC) as mapboxgl.GeoJSONSource | undefined;
  if (pinSrc) {
    const features: GeoJSON.Feature[] = [];
    const start = firstSnappedPoint(segments);
    const end = lastSnappedPoint(segments);
    if (start) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: start },
        properties: { kind: "start" },
      });
    }
    if (end && (!start || end[0] !== start[0] || end[1] !== start[1])) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: end },
        properties: { kind: "end" },
      });
    }
    pinSrc.setData({ type: "FeatureCollection", features });
  }
  const loopSrc = map.getSource(LOOP_SRC) as mapboxgl.GeoJSONSource | undefined;
  if (loopSrc) {
    loopSrc.setData({
      type: "FeatureCollection",
      features:
        mode === "loop" && loopStart
          ? [{ type: "Feature", geometry: { type: "Point", coordinates: loopStart }, properties: {} }]
          : [],
    });
  }
}

export default function RouteLayers({ rawPreview }: { rawPreview: LngLat[] }) {
  const map = useMap();
  const segments = useTrace((s) => s.segments);
  const hoverPoint = useTrace((s) => s.hoverPoint);
  const mode = useTrace((s) => s.mode);
  const loopStart = useTrace((s) => s.loopStart);

  // A style change (theme toggle, or any setStyle) drops every custom source
  // and layer, so re-add ours whenever the style reports in without them.
  useEffect(() => {
    const ensure = () => {
      if (map.getLayer("hover-dot")) return; // the last layer addLayers adds
      try {
        addLayers(map); // idempotent: only adds what's missing
        paint(map);
      } catch {
        // Style still loading; the next style event will try again.
      }
    };
    ensure();
    const events = ["style.load", "styledata", "idle"] as const;
    events.forEach((e) => map.on(e, ensure));
    return () => events.forEach((e) => map.off(e, ensure));
  }, [map]);

  useEffect(() => {
    paint(map);
  }, [map, segments, mode, loopStart]);

  useEffect(() => {
    const hoverSrc = map.getSource(HOVER_SRC) as mapboxgl.GeoJSONSource | undefined;
    if (!hoverSrc) return;
    hoverSrc.setData({
      type: "FeatureCollection",
      features: hoverPoint
        ? [
            {
              type: "Feature",
              geometry: { type: "Point", coordinates: hoverPoint },
              properties: {},
            },
          ]
        : [],
    });
  }, [hoverPoint, map]);

  useEffect(() => {
    const rawSrc = map.getSource(RAW_SRC) as mapboxgl.GeoJSONSource | undefined;
    if (!rawSrc) return;
    rawSrc.setData({
      type: "Feature",
      geometry: { type: "LineString", coordinates: rawPreview },
      properties: {},
    });
  }, [rawPreview, map]);

  return null;
}
