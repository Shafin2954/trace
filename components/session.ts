"use client";

import { useEffect } from "react";
import { fromHash, toHash } from "@/lib/geo/hash";
import { fetchProfile } from "@/lib/geo/elevation";
import { cancelPending } from "@/lib/route/engine";
import { mergedLine, routeStart } from "@/lib/route/edit";
import { claim, isMine, listSavedRoutes, readPrefs, writeDraft, writePrefs } from "@/lib/storage";
import { useTrace } from "@/lib/store";

/** Things that keep the store, the URL and this browser's storage in step. */

function firstUnits() {
  return /-(US|LR|MM)$/i.test(navigator.language) ? "mi" : "km";
}

function openHash() {
  const hash = location.hash.slice(1);
  if (!hash) return;
  const { set, commit, notify, fitTo, segments } = useTrace.getState();
  const route = fromHash(hash);
  if (!route) {
    history.replaceState(null, "", location.pathname);
    notify("error", "That link is damaged or cut short, so its route can't be shown.");
    return;
  }
  cancelPending();
  // Reloading your own work carries on editing. Anyone else's opens read-only,
  // so a stray tap can't change it.
  const mine = isMine(hash);
  claim(mine ? hash : null);
  // The same route under "Your routes", so saving again updates it.
  const saved = mine ? listSavedRoutes().find((r) => r.hash === toHash(route.segments, route.activity, route.name || r.name)) : null;
  const next = { segments: route.segments, pin: null, name: route.name, savedId: saved?.id ?? null };
  if (segments.length > 0) commit(next);
  else set(next);
  set({ activity: route.activity, view: mine ? "edit" : "shared", notice: null, loopStart: routeStart(route.segments) });
  fitTo(mergedLine(route.segments));
}

/** Read saved preferences and any route in the URL, then keep both up to date. */
export function useSession() {
  useEffect(() => {
    const { set } = useTrace.getState();
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const saved = readPrefs();
    set({
      units: saved.units ?? firstUnits(),
      theme: saved.theme ?? theme,
      basemap: saved.basemap ?? "streets",
      activity: saved.activity ?? "run",
    });
    openHash();
    set({ ready: true });
    window.addEventListener("hashchange", openHash);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const write = () => {
      clearTimeout(timer);
      timer = undefined;
      const { segments, activity, name, view } = useTrace.getState();
      if (view === "shared") return;
      const hash = segments.length ? toHash(segments, activity, name.trim()) : null;
      history.replaceState(null, "", hash ? `#${hash}` : location.pathname);
      writeDraft(hash);
    };
    const flush = () => timer !== undefined && write();

    const stop = useTrace.subscribe((s, prev) => {
      if (s.theme !== prev.theme) document.documentElement.dataset.theme = s.theme;
      if (s.units !== prev.units || s.theme !== prev.theme || s.basemap !== prev.basemap) {
        writePrefs({ units: s.units, theme: s.theme, basemap: s.basemap });
      }
      if (s.view !== "edit") return;
      if (s.activity !== prev.activity) writePrefs({ activity: s.activity });
      // Browsers limit how often the URL may change, and encoding a long route takes a moment.
      if (s.segments !== prev.segments || s.activity !== prev.activity || s.name !== prev.name || s.view !== prev.view) {
        clearTimeout(timer);
        timer = setTimeout(write, 200);
      }
    });
    window.addEventListener("pagehide", flush);
    return () => {
      flush();
      stop();
      window.removeEventListener("hashchange", openHash);
      window.removeEventListener("pagehide", flush);
    };
  }, []);
}

/** Look up heights once the route stops changing. */
export function useElevationLookup() {
  const segments = useTrace((s) => s.segments);
  useEffect(() => {
    if (segments.length === 0) return;
    const line = mergedLine(segments);
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetchProfile(line, ac.signal)
        .catch(() => null)
        .then((profile) => {
          if (!ac.signal.aborted) useTrace.getState().set({ elevation: { line, profile } });
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [segments]);
}
