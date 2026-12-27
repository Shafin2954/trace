"use client";

import { useEffect, useId, useRef, useState } from "react";
import { closePopover } from "./controls";
import { searchPlaces, type Place } from "@/lib/mapbox/client";
import { readPrefs } from "@/lib/storage";
import { useTrace } from "@/lib/store";

export default function SearchBox({ autoFocus }: { autoFocus?: boolean }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; places: Place[]; error?: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const query = q.trim();

  useEffect(() => {
    if (query.length < 2) return;
    const ac = new AbortController();
    const t = setTimeout(() => {
      // The map's position is saved as it moves: prefer places near what's on screen.
      searchPlaces(query, readPrefs().view?.center ?? null, ac.signal)
        .then((places) => setFound({ q: query, places }))
        .catch((err: Error) => {
          if (!ac.signal.aborted) setFound({ q: query, places: [], error: err.message });
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [query]);

  function go(place: Place, el: Element) {
    const { mode, set, flyTo } = useTrace.getState();
    set(mode === "loop" ? { loopStart: place.center } : { found: place.center });
    flyTo(place.center, 14);
    setQ("");
    setFound(null);
    closePopover(el);
  }

  const results = query.length >= 2 ? found : null;
  return (
    <div ref={root}>
      <label htmlFor={id} className="sr-only">
        Find a place
      </label>
      <input
        id={id}
        type="search"
        // The attribute itself, which React leaves off: opening a popover focuses
        // whatever carries it, soon enough for iOS to bring up the keyboard.
        ref={(el) => void (autoFocus && el?.setAttribute("autofocus", ""))}
        autoComplete="off"
        placeholder="Find a city, street or park"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // Closing hands focus back to the search button, which this same key press would open again.
          e.preventDefault();
          if (results?.q === query && results.places[0]) go(results.places[0], e.currentTarget);
        }}
        className="field"
      />
      <div role="status" className="text-sm font-medium text-ink-2">
        {results?.error ? <p className="pt-2">{results.error}</p> : null}
        {results && !results.error && results.places.length === 0 ? <p className="pt-2">No places match “{results.q}”.</p> : null}
        {results && results.places.length > 0 ? <span className="sr-only">{results.places.length} places found</span> : null}
      </div>
      {results && results.places.length > 0 && (
        <ul className="-mx-2 mt-1">
          {results.places.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={(e) => go(p, e.currentTarget)}
                className="min-h-11 w-full rounded-control px-2 py-1.5 text-left text-sm hover:bg-well"
              >
                <span className="block font-semibold">{p.name}</span>
                <span className="block text-[0.8125rem] font-medium text-ink-2">{p.detail}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
