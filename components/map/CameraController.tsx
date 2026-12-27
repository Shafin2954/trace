"use client";

import { useEffect } from "react";
import { useMap } from "./MapContext";
import { useTrace } from "@/lib/store";

/** Room the floating panels take up, so routes are framed in the clear part of the map. */
export function clearArea() {
  const margin = 40;
  const out = { top: margin, right: margin, bottom: margin, left: margin };
  const { innerWidth: w, innerHeight: h } = window;
  for (const el of document.querySelectorAll<HTMLElement>("[data-covers]")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    if (el.dataset.covers === "top") out.top = Math.max(out.top, r.bottom + margin / 2);
    if (el.dataset.covers === "bottom") out.bottom = Math.max(out.bottom, h - r.top + margin / 2);
    if (el.dataset.covers === "right") out.right = Math.max(out.right, w - r.left + margin / 2);
    if (el.dataset.covers === "left") out.left = Math.max(out.left, r.right + margin / 2);
  }
  // Always leave something to fit into, or Mapbox gives up.
  out.left = Math.min(out.left, w - out.right - 160);
  out.bottom = Math.min(out.bottom, h - out.top - 140);
  return out;
}

/** Moves the map when something asks it to (store.fitTo / store.flyTo). */
export default function CameraController() {
  const map = useMap();
  const camera = useTrace((s) => s.camera);

  useEffect(() => {
    if (!camera) return;
    // Wait a frame: the same change may have opened or closed a panel.
    const frame = requestAnimationFrame(() => {
      if (camera.kind === "fly") {
        const zoom = camera.zoom ?? Math.max(map.getZoom(), 14);
        // Jumping across an ocean is quicker and calmer than flying over it.
        const far = map.getCenter().distanceTo({ lng: camera.center[0], lat: camera.center[1] } as mapboxgl.LngLat) > 200_000;
        if (far) map.jumpTo({ center: camera.center, zoom });
        else map.easeTo({ center: camera.center, zoom, duration: 700 });
        return;
      }
      const lngs = camera.coords.map((c) => c[0]);
      const lats = camera.coords.map((c) => c[1]);
      if (lngs.length === 0) return;
      const min = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);
      const max = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
      map.fitBounds(
        [
          [min(lngs), min(lats)],
          [max(lngs), max(lats)],
        ],
        { padding: clearArea(), maxZoom: 16, duration: 700, linear: true },
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [camera, map]);

  return null;
}
