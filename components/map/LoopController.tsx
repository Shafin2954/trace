"use client";

import { useEffect } from "react";
import { useMap } from "./MapContext";
import { useTrace } from "@/lib/store";

/** Loop mode: a click on the map picks where the loop starts. */
export default function LoopController() {
  const map = useMap();
  const mode = useTrace((s) => s.mode);
  const hasStart = useTrace((s) => s.loopStart !== null);

  useEffect(() => {
    if (mode !== "loop") return;
    map.getCanvas().style.cursor = "crosshair";
    const onClick = (e: mapboxgl.MapMouseEvent) => {
      useTrace.getState().setLoopStart([e.lngLat.lng, e.lngLat.lat]);
    };
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
      map.getCanvas().style.cursor = "";
    };
  }, [map, mode]);

  if (mode !== "loop" || hasStart) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full bg-zinc-900/85 px-3.5 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur">
      Click the map to choose where your loop starts
    </div>
  );
}
