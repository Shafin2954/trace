"use client";

import { useCallback, useEffect, useState } from "react";
import MapCanvas from "./map/MapCanvas";
import RouteLayers from "./map/RouteLayers";
import WaypointController from "./map/WaypointController";
import FreehandController from "./map/FreehandController";
import LoopController from "./map/LoopController";
import CameraController from "./map/CameraController";
import SidePanel from "./panel/SidePanel";
import ElevationProfile from "./panel/ElevationProfile";
import { useTrace, mergedLine } from "@/lib/store";
import { fromHash, toHash } from "@/lib/geo/hash";
import type { LngLat } from "@/types";

export default function MapShell() {
  const [rawPreview, setRawPreview] = useState<LngLat[]>([]);
  const setStateBulk = useTrace((s) => s.hydrate);

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return;
    const restored = fromHash(hash);
    if (!restored) return;
    setStateBulk({
      segments: restored.segments,
      activity: restored.activity,
      units: restored.units,
      style: restored.style,
    });
    // Shared links can be anywhere in the world: go to the route.
    useTrace.getState().fitTo(mergedLine(restored.segments));
  }, [setStateBulk]);

  // Keep the URL hash in sync with the route. This must stay *after* the
  // restore effect above: effects run children-first and in declaration
  // order, so syncing from a child (or before the restore) would wipe a
  // shared link's hash before it was read.
  const segments = useTrace((s) => s.segments);
  const activity = useTrace((s) => s.activity);
  const units = useTrace((s) => s.units);
  const style = useTrace((s) => s.style);
  useEffect(() => {
    if (segments.length === 0) {
      if (location.hash) history.replaceState(null, "", location.pathname);
      return;
    }
    history.replaceState(null, "", `#${toHash(segments, activity, units, style)}`);
  }, [segments, activity, units, style]);

  const handlePreview = useCallback((c: LngLat[]) => {
    setRawPreview(c);
  }, []);

  return (
    <div className="relative h-full w-full">
      <MapCanvas>
        <RouteLayers rawPreview={rawPreview} />
        <WaypointController />
        <FreehandController onPreviewChange={handlePreview} />
        <LoopController />
        <CameraController />
      </MapCanvas>
      <SidePanel />
      <ElevationProfile />
    </div>
  );
}
