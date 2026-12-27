"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { MapMouseEvent } from "mapbox-gl";
import { useMap } from "./MapContext";
import { LOOPS_LAYER, setData } from "./RouteLayers";
import { currentLoops, useTrace } from "@/lib/store";
import { addPoint, backToStart, bendRoute, insertPoint, moveAnchor, pickLoop, removeAnchor } from "@/lib/route/engine";
import { anchorRange, anchorsOf, grabRange, isClosed, mergedLine } from "@/lib/route/edit";
import { haversine } from "@/lib/geo/distance";
import { cumulative, nearestOnLine, pointAt } from "@/lib/geo/line";
import type { LngLat } from "@/types";

const DRAG_PX = 5;

type Grab =
  | { kind: "anchor"; index: number; from: LngLat }
  | { kind: "line"; at: number; from: LngLat }
  | { kind: "loopStart"; from: LngLat };

/**
 * Points and Loop modes. A tap adds a point (or sets where the loop starts);
 * dragging a point moves it; dragging the line anywhere bends the route there.
 */
export default function PointController() {
  const map = useMap();
  const mode = useTrace((s) => s.mode);
  const active = useTrace((s) => s.view === "edit" && s.mode !== "freehand");
  const segments = useTrace((s) => s.segments);
  // The point whose menu is open. Tied to the route it was opened on.
  const [selected, setSelected] = useState<{ index: number; on: typeof segments } | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = map.getCanvas();
    canvas.style.cursor = "crosshair";
    map.doubleClickZoom.disable();
    let grab: Grab | null = null;
    let down = { x: 0, y: 0 };
    let dragging = false;
    let swallowClick = false;

    const pixel = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const lngLat = (px: { x: number; y: number }): LngLat => map.unproject([px.x, px.y]).toArray() as LngLat;
    const gapPx = (p: LngLat, px: { x: number; y: number }) => {
      const q = map.project(p);
      return Math.hypot(q.x - px.x, q.y - px.y);
    };

    const hitTest = (px: { x: number; y: number }, touch: boolean): Grab | null => {
      const { segments, pin, pending, mode, loopStart } = useTrace.getState();
      if (pending > 0) return null;
      const reach = touch ? 24 : 14;
      if (mode === "loop" && loopStart && segments.length === 0) {
        return gapPx(loopStart, px) <= reach ? { kind: "loopStart", from: loopStart } : null;
      }
      const anchors = anchorsOf(segments);
      if (pin && !anchors.length) return gapPx(pin, px) <= reach ? { kind: "anchor", index: 0, from: pin } : null;
      let best: { index: number; from: LngLat; gap: number } | null = null;
      for (const a of anchors) {
        const gap = gapPx(a.coord, px);
        if (gap <= reach && (!best || gap < best.gap)) best = { index: a.index, from: a.coord, gap };
      }
      if (best) return { kind: "anchor", index: best.index, from: best.from };
      const line = mergedLine(segments);
      if (line.length < 2) return null;
      const hit = nearestOnLine(line, lngLat(px));
      return gapPx(hit.point, px) <= (touch ? 18 : 9) ? { kind: "line", at: hit.dist, from: hit.point } : null;
    };

    /** Straight dashes from the new position to where the route will rejoin. */
    const ghost = (g: Grab, to: LngLat) => {
      const { segments } = useTrace.getState();
      const line = mergedLine(segments);
      const coords: LngLat[] = [];
      if (g.kind !== "loopStart" && line.length > 1) {
        const cum = cumulative(line);
        const moved = haversine(g.from, to);
        const [a, b] = g.kind === "line" ? grabRange(segments, g.at, moved) : anchorRange(segments, g.index, moved);
        if (g.kind === "line" || g.index > 0) coords.push(pointAt(line, a, cum));
        coords.push(to);
        if (g.kind === "line" || g.index < segments.length) coords.push(pointAt(line, b, cum));
      }
      setData(map, "ghost", {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords.length > 1 ? coords : [to, to] } }],
      });
      setData(map, "hover", {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: to } }],
      });
    };
    const clearGhost = () => {
      const empty = { type: "FeatureCollection" as const, features: [] };
      setData(map, "ghost", empty);
      setData(map, "hover", empty);
    };

    const onDown = (e: PointerEvent) => {
      swallowClick = false;
      if (!e.isPrimary) return stop();
      if (e.button !== 0) return;
      down = pixel(e);
      grab = hitTest(down, e.pointerType === "touch");
      if (grab) map.dragPan.disable(); // before Mapbox hears about it
    };
    const onMove = (e: PointerEvent) => {
      const px = pixel(e);
      if (!grab) {
        if (e.pointerType === "mouse" && e.target === canvas && e.buttons === 0) {
          canvas.style.cursor = hitTest(px, false) ? "grab" : "crosshair";
        }
        return;
      }
      if (!dragging && Math.hypot(px.x - down.x, px.y - down.y) < DRAG_PX) return;
      dragging = true;
      canvas.style.cursor = "grabbing";
      setSelected(null);
      ghost(grab, lngLat(px));
    };
    const stop = () => {
      if (!grab) return;
      grab = null;
      dragging = false;
      clearGhost();
      map.dragPan.enable();
      canvas.style.cursor = "crosshair";
    };
    const onUp = (e: PointerEvent) => {
      const g = grab;
      const moved = dragging;
      if (!g) return;
      const to = lngLat(pixel(e));
      stop();
      if (!moved) return;
      swallowClick = true;
      if (g.kind === "line") void bendRoute(g.at, g.from, to);
      else if (g.kind === "anchor") void moveAnchor(g.index, to);
      else useTrace.getState().set({ loopStart: to });
    };

    const onClick = (e: MapMouseEvent) => {
      if (swallowClick) return;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
      const state = useTrace.getState();
      const touch = window.matchMedia("(pointer: coarse)").matches;
      if (state.mode === "loop") {
        if (currentLoops(state) && map.getLayer(LOOPS_LAYER)) {
          const [hit] = map.queryRenderedFeatures(e.point, { layers: [LOOPS_LAYER] });
          if (hit) return pickLoop(Number(hit.properties?.index));
        }
        state.set({ loopStart: p, notice: null });
        return;
      }
      const hit = hitTest(e.point, touch);
      if (hit && hit.kind !== "loopStart") {
        const index = hit.kind === "anchor" ? hit.index : insertPoint(hit.at);
        setSelected({ index, on: useTrace.getState().segments });
        return;
      }
      setSelected(null);
      void addPoint(p);
    };

    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    map.on("click", onClick);
    return () => {
      stop();
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      map.off("click", onClick);
      map.doubleClickZoom.enable();
      canvas.style.cursor = "";
    };
  }, [map, active]);

  if (!selected || mode !== "waypoint" || !active || selected.on !== segments) return null;
  return <PointMenu index={selected.index} onClose={() => setSelected(null)} />;
}

function PointMenu({ index, onClose }: { index: number; onClose: () => void }) {
  const map = useMap();
  const segments = useTrace((s) => s.segments);
  const pin = useTrace((s) => s.pin);
  const ref = useRef<HTMLDivElement>(null);
  const coord = anchorsOf(segments)[index]?.coord ?? pin;
  const closed = isClosed(segments);
  const isEnd = segments.length > 0 && (index === 0 || index === segments.length);

  useEffect(() => {
    const el = ref.current;
    if (!el || !coord) return;
    const follow = () => {
      const p = map.project(coord);
      const half = el.offsetWidth / 2;
      const x = Math.max(half + 8, Math.min(window.innerWidth - half - 8, p.x));
      el.style.transform = `translate(${x - half}px, ${p.y - el.offsetHeight - 18}px)`;
    };
    follow();
    map.on("move", follow);
    return () => {
      map.off("move", follow);
    };
  }, [map, coord]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (ref.current?.contains(document.activeElement)) map.getCanvas().focus({ preventScroll: true });
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [map, onClose]);

  if (!coord) return null;
  const act = (fn: () => void) => () => {
    fn();
    onClose();
    map.getCanvas().focus({ preventScroll: true });
  };
  return (
    <div
      ref={ref}
      role="group"
      aria-label="Selected point"
      className="panel absolute left-0 top-0 z-10 flex p-1"
    >
      {isEnd && !closed && (
        <button type="button" className="btn" onClick={act(() => void backToStart())}>
          Back to start
        </button>
      )}
      {!(closed && index === 0) && (
        <button type="button" className="btn" onClick={act(() => void removeAnchor(index))}>
          Remove point
        </button>
      )}
      {segments.length > 0 && !isEnd && (
        <button type="button" className="btn" onClick={act(() => void addPoint(coord))}>
          Route back to here
        </button>
      )}
      <button type="button" className="btn btn-icon text-ink-2" aria-label="Close" onClick={act(() => {})}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
