"use client";

import { useState } from "react";
import { Bookmark, Copy, Download, EllipsisVertical, Search, Share2, Trash2, Watch } from "lucide-react";
import { Button, Choice, closePopover } from "./controls";
import SearchBox from "./SearchBox";
import { useProfile } from "./Stats";
import { useTrace } from "@/lib/store";
import { formatDistance } from "@/lib/geo/distance";
import { downloadFile, gpxFile } from "@/lib/geo/gpx";
import { fromHash, MAX_NAME, toHash, type SharedRoute } from "@/lib/geo/hash";
import { clearRoute, loadRoute, outAndBack, reverse } from "@/lib/route/engine";
import { isClosed, mergedLine, totalDistance } from "@/lib/route/edit";
import { deleteRoute, dropSetAside, listSavedRoutes, readSetAside, restoreRoute, saveRoute, type SavedRoute } from "@/lib/storage";

/** Panels opened from the toolbar. They're native popovers, so Esc, outside clicks and focus return come free. */

export function defaultName(): string {
  const { activity, segments, units } = useTrace.getState();
  const kind = { walk: "walk", run: "run", bike: "ride" }[activity];
  return `${formatDistance(totalDistance(segments), units)} ${units} ${kind}`;
}

function NameField() {
  const name = useTrace((s) => s.name);
  const set = useTrace((s) => s.set);
  useTrace((s) => s.segments); // the placeholder follows the route
  return (
    <label className="block">
      <span className="mb-1 block text-[0.8125rem] font-medium text-ink-2">Route name</span>
      <input
        className="field"
        value={name}
        maxLength={MAX_NAME}
        placeholder={defaultName()}
        onChange={(e) => set({ name: e.target.value })}
      />
    </label>
  );
}

export function SearchButton() {
  return (
    <>
      <Button icon popoverTarget="search" aria-label="Find a place">
        <Search className="size-5" aria-hidden />
      </Button>
      <div id="search" popover="auto" className="panel popover">
        <SearchBox autoFocus />
      </div>
    </>
  );
}

/* ── Share ──────────────────────────────────────────────────────────────── */

export function ShareButton({ label = true }: { label?: boolean }) {
  const hasRoute = useTrace((s) => s.segments.length > 0);
  if (!hasRoute) return null;
  return (
    <>
      <Button look="primary" icon={!label} popoverTarget="share">
        <Share2 className="size-4" aria-hidden />
        <span className={label ? undefined : "sr-only"}>Share</span>
      </Button>
      <div id="share" popover="auto" className="panel popover space-y-4">
        <h2 className="text-lg font-bold">Take it with you</h2>
        <NameField />
        <ShareActions />
      </div>
    </>
  );
}

export function ShareActions() {
  const segments = useTrace((s) => s.segments);
  const activity = useTrace((s) => s.activity);
  const name = useTrace((s) => s.name);
  const { profile, loading } = useProfile();
  const [copied, setCopied] = useState<"yes" | "manual" | null>(null);

  const file = () => gpxFile(mergedLine(segments), name.trim() || defaultName(), profile);
  const link = () => `${location.origin}${location.pathname}#${toHash(segments, activity, name.trim())}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link());
      setCopied("yes");
      setTimeout(() => setCopied(null), 2500);
    } catch {
      setCopied("manual");
    }
  }

  async function send() {
    const gpx = file();
    if (!canShareFiles(gpx)) return downloadFile(gpx);
    try {
      await navigator.share({ files: [gpx], title: gpx.name });
    } catch (err) {
      // Closing the share sheet isn't a failure; anything else gets the file itself.
      if ((err as Error).name !== "AbortError") downloadFile(gpx);
    }
  }

  const phone = canShareFiles();
  return (
    <div className="space-y-3">
      <div className="grid gap-2">
        <Button look="primary" off={loading} onClick={() => void send()}>
          {phone ? <Watch className="size-4" aria-hidden /> : <Download className="size-4" aria-hidden />}
          {phone ? "Send to watch app" : "Download GPX for a watch"}
        </Button>
        <Button look="line" onClick={() => void copy()}>
          <Copy className="size-4" aria-hidden />
          <span aria-live="polite">{copied === "yes" ? "Link copied" : "Copy link"}</span>
        </Button>
      </div>
      {copied === "manual" && (
        <label className="block text-[0.8125rem] font-medium text-ink-2">
          Copying is blocked here. Select the link and copy it:
          <input className="field mt-1" readOnly value={link()} onFocus={(e) => e.target.select()} />
        </label>
      )}
      <p className="text-[0.8125rem]/[1.125rem] font-medium text-ink-2">
        {phone
          ? "Pick your watch’s app in the list, such as Garmin Connect, COROS or Suunto."
          : "Import the file in Garmin Connect, COROS, Suunto, Komoot or Strava."}{" "}
        The link holds the whole route, so nothing is stored online.
      </p>
    </div>
  );
}

function canShareFiles(file?: File): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  // Desktop share sheets rarely lead to a watch app; a download is more use there.
  if (!window.matchMedia("(pointer: coarse)").matches) return false;
  return navigator.canShare({ files: [file ?? new File([""], "route.gpx", { type: "application/gpx+xml" })] });
}

/* ── Saved routes ───────────────────────────────────────────────────────── */

export function saveCurrent(): boolean {
  const { segments, activity, name, notify } = useTrace.getState();
  const title = name.trim() || defaultName();
  const ok = saveRoute(title, toHash(segments, activity, title), totalDistance(segments));
  if (ok) notify("info", `Saved “${title}” in this browser.`);
  else notify("error", "This browser is out of space, so the route wasn't saved. Copy the link instead.");
  return ok;
}

export function RoutesButton({ label = true }: { label?: boolean }) {
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const units = useTrace((s) => s.units);
  const hasRoute = useTrace((s) => s.segments.length > 0);
  // A route that was being made when something else took its place.
  const [unfinished, setUnfinished] = useState<SharedRoute | null>(null);
  const refresh = () => {
    setRoutes(listSavedRoutes());
    const hash = readSetAside();
    setUnfinished(hash ? fromHash(hash) : null);
  };

  function open(route: SavedRoute, el: Element) {
    const restored = fromHash(route.hash);
    if (!restored) return useTrace.getState().notify("error", "That saved route is damaged and can't be opened.");
    loadRoute({ ...restored, name: restored.name || route.name });
    closePopover(el);
  }

  function remove(route: SavedRoute, el: HTMLElement) {
    // Keep focus in the list once this row is gone.
    const popover = el.closest<HTMLElement>("[popover]");
    deleteRoute(route.id);
    refresh();
    popover?.focus();
    useTrace.getState().notify("info", `Deleted “${route.name}”.`, {
      label: "Undo",
      run: () => {
        restoreRoute(route);
        refresh();
        useTrace.getState().set({ notice: null });
      },
    });
  }

  return (
    <>
      <Button popoverTarget="routes" icon={!label}>
        <Bookmark className="size-4" aria-hidden />
        <span className={label ? undefined : "sr-only"}>Routes</span>
      </Button>
      <div
        id="routes"
        popover="auto"
        tabIndex={-1}
        className="panel popover space-y-4 focus:outline-none"
        onToggle={(e) => e.newState === "open" && refresh()}
      >
        <h2 className="text-lg font-bold">Your routes</h2>
        {hasRoute && (
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <NameField />
            </div>
            <Button look="primary" onClick={() => saveCurrent() && refresh()}>
              Save
            </Button>
          </div>
        )}
        {unfinished && (
          <Button
            look="line"
            className="w-full"
            onClick={(e) => {
              dropSetAside();
              loadRoute(unfinished);
              closePopover(e.currentTarget);
            }}
          >
            Go back to your unfinished {formatDistance(totalDistance(unfinished.segments), units)} {units}
          </Button>
        )}
        {routes.length === 0 ? (
          <p className="text-sm font-medium text-ink-2">Routes you save are kept in this browser. None yet.</p>
        ) : (
          <ul className="-mx-2">
            {routes.map((r) => (
              <li key={r.id} className="flex items-center">
                <button
                  type="button"
                  onClick={(e) => open(r, e.currentTarget)}
                  className="min-h-11 min-w-0 flex-1 rounded-control px-2 py-1.5 text-left hover:bg-well"
                >
                  <span className="block truncate text-sm font-semibold">{r.name}</span>
                  <span className="block text-[0.8125rem] font-medium tabular-nums text-ink-2">
                    {formatDistance(r.distanceM, units)} {units}
                  </span>
                </button>
                <Button icon aria-label={`Delete ${r.name}`} onClick={(e) => remove(r, e.currentTarget)}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

/* ── Everything else ────────────────────────────────────────────────────── */

export function MoreButton({ shortcuts }: { shortcuts?: boolean }) {
  const set = useTrace((s) => s.set);
  const units = useTrace((s) => s.units);
  const theme = useTrace((s) => s.theme);
  const basemap = useTrace((s) => s.basemap);
  const editable = useTrace((s) => s.view === "edit" && (s.segments.length > 0 || s.pin !== null));
  const open = useTrace((s) => s.segments.length > 0 && !isClosed(s.segments));
  const act = (fn: () => void) => (e: React.MouseEvent) => {
    fn();
    closePopover(e.currentTarget);
  };
  return (
    <>
      <Button icon popoverTarget="more" aria-label="More options">
        <EllipsisVertical className="size-5" aria-hidden />
      </Button>
      <div id="more" popover="auto" className="panel popover space-y-4">
        <h2 className="sr-only">More options</h2>
        {editable && (
          <div className="-mx-1 -mt-1 grid gap-1 border-b border-rule pb-2">
            <Button className="justify-start" onClick={act(() => void reverse())}>
              Reverse direction
            </Button>
            {open && (
              <Button className="justify-start" onClick={act(() => void outAndBack())}>
                Come back the same way
              </Button>
            )}
            <Button className="justify-start" onClick={act(clearRoute)}>
              Clear the map
            </Button>
          </div>
        )}
        <Choice
          look="boxes"
          label="Map"
          value={basemap}
          onChange={(v) => set({ basemap: v })}
          options={[
            { value: "streets", label: "Streets" },
            { value: "outdoors", label: "Trails and contours" },
          ]}
        />
        <Choice
          look="boxes"
          label="Theme"
          value={theme}
          onChange={(v) => set({ theme: v })}
          options={[
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
        <Choice
          look="boxes"
          label="Units"
          value={units}
          onChange={(v) => set({ units: v })}
          options={[
            { value: "km", label: "Kilometres" },
            { value: "mi", label: "Miles" },
          ]}
        />
        {shortcuts && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-rule pt-3 text-[0.8125rem] font-medium text-ink-2">
            {[
              ["1 2 3", "Draw, Points, Loop"],
              ["Space", "Hold to move the map while drawing"],
              ["Ctrl Z", "Undo (add Shift to redo)"],
              ["Enter", "Add a point at the map’s centre"],
            ].map(([key, what]) => (
              <div key={key} className="contents">
                <dt className="font-semibold text-ink">{key}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </>
  );
}
