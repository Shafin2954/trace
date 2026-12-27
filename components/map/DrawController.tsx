"use client";

import { useEffect } from "react";
import { useMap } from "./MapContext";
import { useTrace } from "@/lib/store";
import { addStroke, changeMode } from "@/lib/route/engine";
import { lineLength } from "@/lib/geo/distance";
import type { LngLat } from "@/types";

const MIN_STEP_PX = 4;
const MIN_STROKE_PX = 24;

/**
 * Draw mode. One finger (or the mouse button) draws; two fingers, the wheel, or
 * holding Space moves the map. A second finger landing means "I wanted to move
 * the map", so it discards the stroke rather than sending it off as a route.
 */
export default function DrawController() {
  const map = useMap();
  const active = useTrace((s) => s.mode === "freehand" && s.view === "edit");

  useEffect(() => {
    if (!active) return;
    const canvas = map.getCanvas();
    const container = map.getCanvasContainer();
    let points: LngLat[] = [];
    let last: { x: number; y: number } | null = null;
    let travelled = 0;
    let pointer: number | null = null;
    let fingers = 0;
    let space = false;

    map.dragPan.disable();
    map.doubleClickZoom.disable();
    map.boxZoom.disable();
    canvas.style.cursor = "crosshair";
    // Stop the browser taking over a finger drag. (Disabling dragPan makes Mapbox hand it back.)
    container.style.touchAction = "none";
    canvas.style.touchAction = "none";

    const discard = () => {
      if (pointer === null) return;
      pointer = null;
      points = [];
      last = null;
      useTrace.getState().set({ stroke: [] });
    };

    const place = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const push = (px: { x: number; y: number }) => {
      const p = map.unproject([px.x, px.y]);
      points.push([p.lng, p.lat]);
      last = px;
    };

    const onDown = (e: PointerEvent) => {
      if (space || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (pointer !== null || fingers > 1) return discard();
      pointer = e.pointerId;
      points = [];
      travelled = 0;
      push(place(e));
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointer || !last) return;
      const px = place(e);
      const step = Math.hypot(px.x - last.x, px.y - last.y);
      if (step < MIN_STEP_PX) return;
      travelled += step;
      push(px);
      if (travelled > 8) useTrace.getState().set({ stroke: points.slice() });
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return;
      const stroke = points;
      const long = travelled >= MIN_STROKE_PX;
      discard();
      if (!long) {
        useTrace.getState().notify("info", "Press and drag to draw. For single taps, use Points.", {
          label: "Switch to Points",
          run: () => changeMode("waypoint"),
        });
        return;
      }
      const c = map.getCenter();
      const [a, b] = [map.project(c), map.project(c)];
      a.x -= 50;
      b.x += 50;
      const metersPerPixel = lineLength([map.unproject(a).toArray() as LngLat, map.unproject(b).toArray() as LngLat]) / 100;
      void addStroke(stroke, metersPerPixel);
    };
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === pointer) discard();
    };

    // Capture phase: this has to run before Mapbox sees the second finger, so
    // that panning is already on when it does.
    const onTouch = (e: TouchEvent) => {
      fingers = e.touches.length;
      if (fingers > 1) {
        discard();
        map.dragPan.enable();
      } else if (fingers === 0) {
        map.dragPan.disable();
      }
      container.style.touchAction = "none";
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const focus = document.activeElement;
      // The mode switch keeps focus after it's used, and Space does nothing on a chosen radio.
      const idle = !focus || focus === document.body || focus === canvas || focus.matches("input[type=radio]:checked");
      if (!idle) return;
      e.preventDefault();
      if (e.repeat) return;
      space = e.type === "keydown";
      if (space) {
        discard();
        map.dragPan.enable();
        canvas.style.cursor = "grab";
      } else {
        map.dragPan.disable();
        canvas.style.cursor = "crosshair";
      }
    };

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    const touch = { capture: true, passive: true } as const;
    for (const t of ["touchstart", "touchend", "touchcancel"] as const) window.addEventListener(t, onTouch, touch);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);

    return () => {
      discard();
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      for (const t of ["touchstart", "touchend", "touchcancel"] as const) window.removeEventListener(t, onTouch, touch);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      canvas.style.cursor = "";
      canvas.style.touchAction = "";
      container.style.touchAction = "";
      map.dragPan.enable();
      map.doubleClickZoom.enable();
      map.boxZoom.enable();
    };
  }, [map, active]);

  return null;
}
