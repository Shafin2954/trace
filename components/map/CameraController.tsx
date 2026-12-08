"use client";

import { useEffect } from "react";
import { useMap } from "./MapContext";
import { useTrace } from "@/lib/store";

/** Keeps routes clear of the floating side panel and elevation chart. */
function padding() {
  const wide = window.innerWidth >= 768;
  return { top: 48, right: 48, bottom: wide ? 250 : 48, left: wide ? 380 : 48 };
}

/** Moves the map when something asks it to (store.fitTo / store.flyTo). */
export default function CameraController() {
  const map = useMap();
  const camera = useTrace((s) => s.camera);

  useEffect(() => {
    if (!camera) return;
    if (camera.kind === "fly") {
      map.flyTo({ center: camera.center, zoom: Math.max(map.getZoom(), 14), padding: padding(), duration: 900 });
      return;
    }
    const coords = camera.coords;
    if (coords.length === 0) return;
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    for (const [lng, lat] of coords) {
      minLng = Math.min(minLng, lng);
      minLat = Math.min(minLat, lat);
      maxLng = Math.max(maxLng, lng);
      maxLat = Math.max(maxLat, lat);
    }
    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      { padding: padding(), maxZoom: 16, duration: 900 },
    );
  }, [camera, map]);

  return null;
}
