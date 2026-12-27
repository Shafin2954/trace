"use client";

import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { MapContext } from "./MapContext";
import { useTrace } from "@/lib/store";
import { readPrefs, writePrefs } from "@/lib/storage";
import type { Basemap, Theme } from "@/types";

const TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "";

export function styleUrl(basemap: Basemap, theme: Theme) {
  if (basemap === "outdoors") return "mapbox://styles/mapbox/outdoors-v12";
  return theme === "dark" ? "mapbox://styles/mapbox/dark-v11" : "mapbox://styles/mapbox/light-v11";
}

const MAP_LABEL = "Map. Arrow keys move it, plus and minus zoom, Enter puts a point at the centre.";

export default function MapCanvas({ children }: { children?: React.ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const style = useTrace((s) => styleUrl(s.basemap, s.theme));
  // The style the map is showing. Re-applying the same one would wipe the
  // route layers for nothing, so only call setStyle on a real change.
  const applied = useRef(style);

  useEffect(() => {
    if (!containerRef.current || !TOKEN) return;
    mapboxgl.accessToken = TOKEN;
    const { basemap, theme } = useTrace.getState();
    applied.current = styleUrl(basemap, theme);
    const last = readPrefs().view;
    const m = new mapboxgl.Map({
      container: containerRef.current,
      style: applied.current,
      center: last?.center ?? [-73.9857, 40.7484],
      zoom: last?.zoom ?? 12.5,
      attributionControl: true,
      // A planning map stays flat and north-up, like the paper kind.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    });
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.getCanvas().setAttribute("aria-label", MAP_LABEL);
    // Come back to the same place next time.
    m.on("moveend", () => {
      const c = m.getCenter().wrap();
      writePrefs({ view: { center: [c.lng, c.lat], zoom: m.getZoom() } });
    });
    // Not "load": that waits for every tile, and until then taps would do nothing.
    m.once("style.load", () => setMap(m));
    return () => {
      setMap(null);
      m.remove();
    };
  }, []);

  useEffect(() => {
    if (!map || applied.current === style) return;
    applied.current = style;
    // A full swap (no diff): our own layers are re-added on style.load, and
    // diffing them away mid-render can crash an in-flight symbol placement.
    // (The bundled types wrongly mark the font options as required; passing
    // them as undefined would override the map's own defaults.)
    map.setStyle(style, { diff: false } as Parameters<mapboxgl.Map["setStyle"]>[1]);
  }, [style, map]);

  if (!TOKEN) return <MissingToken />;

  // h-full/w-full matter: mapbox-gl.css is unlayered, so its `.mapboxgl-map { position: relative }`
  // beats Tailwind's layered `absolute inset-0`, and without an explicit size the map collapses to 300px.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" />
      {map ? <MapContext.Provider value={map}>{children}</MapContext.Provider> : null}
    </div>
  );
}

function MissingToken() {
  return (
    <div className="absolute inset-0 grid place-items-center p-8">
      <div className="panel max-w-md space-y-3 p-6">
        <h2 className="text-lg font-bold">The map needs a Mapbox token</h2>
        <p className="text-sm text-ink-2">
          Put a public token in <code>.env.local</code> as both <code>NEXT_PUBLIC_MAPBOX_TOKEN</code> and{" "}
          <code>MAPBOX_TOKEN</code>, then restart the dev server. You can get a free one from{" "}
          <a href="https://account.mapbox.com/access-tokens" target="_blank" rel="noreferrer" className="underline">
            your Mapbox account
          </a>
          .
        </p>
      </div>
    </div>
  );
}
