"use client";

import { useEffect, useState } from "react";
import { useMap } from "./MapContext";
import { useTrace } from "@/lib/store";
import { addPoint, changeMode, redo, undo } from "@/lib/route/engine";
import type { LngLat, Mode } from "@/types";

const MODES: Record<string, Mode> = { "1": "freehand", "2": "waypoint", "3": "loop" };

/**
 * Everything the pointer does has a keyboard route: focus the map, move it with
 * the arrow keys, and Enter puts a point under the crosshair.
 */
export default function KeyboardController() {
  const map = useMap();
  const editing = useTrace((s) => s.view === "edit");
  const [aiming, setAiming] = useState(false);

  useEffect(() => {
    const canvas = map.getCanvas();
    const onFocus = () => setAiming(canvas.matches(":focus-visible"));
    const onBlur = () => setAiming(false);
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).matches?.("input:not([type=radio]), select, textarea");
      if (typing) return;
      const state = useTrace.getState();
      if (state.view !== "edit") return;
      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (command && (key === "z" || key === "y")) {
        e.preventDefault();
        if (key === "y" || e.shiftKey) redo();
        else undo();
      } else if (!command && !e.altKey && MODES[e.key]) {
        changeMode(MODES[e.key]);
      } else if (e.key === "Enter" && e.target === canvas) {
        e.preventDefault();
        const { x, y } = aimPoint(map);
        const p = map.unproject([x, y]).toArray() as LngLat;
        if (state.mode === "loop") state.set({ loopStart: p });
        else void addPoint(p);
      } else if (e.target === canvas && /^(Arrow|[-+=]$)/.test(e.key)) {
        setAiming(true);
      }
    };
    canvas.addEventListener("focus", onFocus);
    canvas.addEventListener("blur", onBlur);
    canvas.addEventListener("pointerdown", onBlur);
    window.addEventListener("keydown", onKey);
    return () => {
      canvas.removeEventListener("focus", onFocus);
      canvas.removeEventListener("blur", onBlur);
      canvas.removeEventListener("pointerdown", onBlur);
      window.removeEventListener("keydown", onKey);
    };
  }, [map]);

  useEffect(() => {
    map.getCanvas().toggleAttribute("data-aiming", aiming);
  }, [map, aiming]);

  if (!aiming || !editing) return null;
  return (
    <svg
      aria-hidden
      viewBox="-24 -24 48 48"
      className="pointer-events-none absolute left-1/2 top-1/2 h-12 w-12 -translate-x-1/2 -translate-y-1/2"
    >
      {["stroke-sheet [stroke-width:7]", "stroke-course [stroke-width:3]"].map((c) => (
        <path key={c} className={c} fill="none" d="M0-20V-7M0 7V20M-20 0H-7M7 0H20" />
      ))}
    </svg>
  );
}

function aimPoint(map: mapboxgl.Map) {
  const c = map.getCanvas();
  return { x: c.clientWidth / 2, y: c.clientHeight / 2 };
}
