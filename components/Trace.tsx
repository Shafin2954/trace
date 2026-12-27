"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, LocateFixed, Minus, PenLine, Plus, Redo2, Repeat, Search, Spline, Undo2, X } from "lucide-react";
import CameraController from "./map/CameraController";
import DrawController from "./map/DrawController";
import KeyboardController from "./map/KeyboardController";
import MapCanvas from "./map/MapCanvas";
import { useMap } from "./map/MapContext";
import PointController from "./map/PointController";
import RouteLayers from "./map/RouteLayers";
import { useElevationLookup, useSession } from "./session";
import { Button, Choice } from "./ui/controls";
import { useTouch, useWide } from "./ui/hooks";
import LoopPanel from "./ui/LoopPanel";
import { MoreButton, RoutesButton, SaveButtons, SearchButton, ShareActions, ShareButton } from "./ui/popovers";
import SearchBox from "./ui/SearchBox";
import { Profile, Stats, useProfile } from "./ui/Stats";
import { cn } from "@/lib/cn";
import { formatDistance, formatHeight } from "@/lib/geo/distance";
import { fromHash } from "@/lib/geo/hash";
import { locate } from "@/lib/locate";
import { estimateSeconds, formatDuration } from "@/lib/pace";
import { backToStart, changeActivity, changeMode, outAndBack, redo, startNew, undo } from "@/lib/route/engine";
import { isClosed, mergedLine, totalDistance } from "@/lib/route/edit";
import { claim, isClaimed, readDraft } from "@/lib/storage";
import { currentLoops, useTrace } from "@/lib/store";
import type { Activity, Mode } from "@/types";

export default function Trace() {
  useSession();
  useElevationLookup();
  const ready = useTrace((s) => s.ready);
  const wide = useWide();
  return (
    <main className="relative h-full w-full overflow-clip">
      <h1 className="sr-only">Trace route planner</h1>
      {/* Panels come before the map in the DOM, so the keyboard reaches them first. */}
      {ready && (
        <div className="contents">
          {wide ? <WideLayout /> : <PhoneLayout />}
          <Announcer />
        </div>
      )}
      {ready && (
        <MapCanvas>
          <RouteLayers />
          <DrawController />
          <PointController />
          <KeyboardController />
          <CameraController />
          <MapButtons wide={wide} />
        </MapCanvas>
      )}
    </main>
  );
}

/* ── Layouts ────────────────────────────────────────────────────────────── */

function WideLayout() {
  const shared = useTrace((s) => s.view === "shared");
  const hasRoute = useTrace((s) => s.segments.length > 0);
  const busy = useTrace((s) => s.pending > 0);
  const mode = useTrace((s) => s.mode);
  const card = shared ? <SharedCard /> : mode === "loop" ? <LoopPanel /> : hasRoute ? null : <Welcome />;
  return (
    <>
      <div className="pointer-events-none absolute inset-x-4 top-4 z-10 flex items-start justify-between gap-4" data-covers="top">
        <div className="panel pointer-events-auto flex min-h-[3.25rem] items-center">
          <Wordmark />
          {!shared && (
            <>
              <ModeSwitch className="border-l border-rule px-1" />
              <ActivitySelect className="mr-1.5 border-l border-rule pl-1.5" />
            </>
          )}
        </div>
        <div className="panel pointer-events-auto flex min-h-[3.25rem] items-center gap-0.5 px-1">
          <SearchButton />
          {!shared && <UndoRedo />}
          <RoutesButton />
          <MoreButton shortcuts />
          {!shared && <ShareButton />}
        </div>
      </div>
      {card && (
        <div
          className={cn(
            "panel absolute top-[5.25rem] left-4 z-10 w-80 overflow-y-auto p-4",
            hasRoute ? "max-h-[calc(100dvh-16rem)]" : "max-h-[calc(100dvh-7rem)]",
          )}
          data-covers="left"
        >
          {card}
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-4 bottom-14 z-10 flex flex-col items-center gap-3 pr-14">
        <NoticeBar />
        {hasRoute ? (
          <section
            aria-label="Route"
            data-covers="bottom"
            className={cn("panel pointer-events-auto relative flex w-full items-stretch gap-6 px-5 py-3.5", busy && "routing")}
          >
            <div className="flex shrink-0 flex-col justify-center">
              <Stats />
            </div>
            {!shared && <FinishButtons className="flex-col justify-center" />}
            <Profile className="h-[4.75rem] flex-1" />
          </section>
        ) : (
          busy && <div className="panel routing pointer-events-auto relative px-4 py-3 text-sm font-semibold">Finding roads…</div>
        )}
      </div>
    </>
  );
}

function PhoneLayout() {
  const shared = useTrace((s) => s.view === "shared");
  const hasRoute = useTrace((s) => s.segments.length > 0);
  const busy = useTrace((s) => s.pending > 0);
  const mode = useTrace((s) => s.mode);
  const [hills, setHills] = useState(false);
  const sheet = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // The list of loops already says how long and hilly each one is.
  const choosing = useTrace((s) => s.mode === "loop" && s.view === "edit" && currentLoops(s) !== null);

  // Keep Mapbox's logo and attribution, and our own map buttons, above the sheet.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const root = document.documentElement.style;
    const update = () => {
      const side = el.offsetWidth < window.innerWidth - 40;
      root.setProperty("--sheet-inset", side ? "0px" : `${el.offsetHeight}px`);
      el.dataset.covers = side ? "left" : "bottom";
      // With very large text there isn't the height to stack the map buttons.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const top = bar.current?.getBoundingClientRect().bottom ?? 0;
      document.documentElement.toggleAttribute("data-short-map", window.innerHeight - (side ? 0 : el.offsetHeight) - top < 13 * rem);
    };
    const watch = new ResizeObserver(update);
    watch.observe(el);
    if (bar.current) watch.observe(bar.current);
    window.addEventListener("resize", update);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", update);
      root.removeProperty("--sheet-inset");
      document.documentElement.removeAttribute("data-short-map");
    };
  }, []);

  const summary = (
    <>
      <div className="flex items-end justify-between gap-2">
        <Stats compact />
        <Button icon className="-my-1 -mr-2 shrink-0" aria-expanded={hills} aria-label="Elevation profile" onClick={() => setHills(!hills)}>
          {hills ? <ChevronDown className="size-5" aria-hidden /> : <ChevronUp className="size-5" aria-hidden />}
        </Button>
      </div>
      {hills && <Profile className="h-24" />}
    </>
  );

  return (
    <>
      <div
        ref={bar}
        className="pointer-events-none absolute inset-x-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-10 flex flex-wrap items-start justify-between gap-2 sheet-side:left-[23.5rem]"
        data-covers="top"
      >
        <div className="panel pointer-events-auto flex">
          <SearchButton />
          {!shared && <ActivitySelect className="border-l border-rule" />}
        </div>
        <div className="panel pointer-events-auto flex">
          <RoutesButton compact />
          {!shared && <ShareButton label={false} />}
          <MoreButton />
        </div>
      </div>

      <section
        ref={sheet}
        aria-label="Route"
        className={cn(
          "wraps @container/sheet absolute inset-x-0 bottom-0 z-20 flex max-h-[60dvh] flex-col rounded-t-xl bg-sheet pb-[env(safe-area-inset-bottom)] shadow-panel",
          "sheet-side:right-auto sheet-side:left-2 sheet-side:max-h-[calc(100dvh-0.5rem)] sheet-side:w-[22rem]",
          busy && "routing",
        )}
      >
        {/* Beside the map buttons, not under them. */}
        <div className="notice pointer-events-none absolute right-[4.25rem] bottom-full left-3 mb-3 flex justify-center sheet-side:right-3">
          <NoticeBar />
        </div>
        {!shared && <ModeSwitch className="shrink-0 border-b border-rule px-2" />}
        <div className="space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
          {shared ? (
            <SharedCard>{summary}</SharedCard>
          ) : (
            <>
              {mode === "loop" && <LoopPanel compact />}
              {hasRoute ? !choosing && summary : mode !== "loop" && <Welcome compact />}
              {hasRoute && mode !== "loop" && <FinishButtons />}
            </>
          )}
        </div>
      </section>
    </>
  );
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */

function Wordmark() {
  return (
    <div className="flex items-center gap-2 px-4 text-xl leading-none font-extrabold tracking-tight">
      <svg viewBox="0 0 34 20" className="h-5 w-[2.125rem] fill-none stroke-course" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" aria-hidden>
        <path d="M6.5 8 11.5 17h-10z" />
        <path d="M9 8c2-6 7 3 11-.5" />
        <circle cx="26" cy="8" r="5.8" />
        <circle cx="26" cy="8" r="2.2" />
      </svg>
      Trace
    </div>
  );
}

function ModeSwitch({ className }: { className?: string }) {
  const mode = useTrace((s) => s.mode);
  return (
    <Choice<Mode>
      label="How to make a route"
      className={className}
      value={mode}
      onChange={changeMode}
      options={[
        // On a narrow sheet with large text, the words matter more than the pictures.
        { value: "freehand", label: "Draw", icon: <PenLine className="size-4 @max-xs/sheet:hidden" aria-hidden /> },
        { value: "waypoint", label: "Points", icon: <Spline className="size-4 @max-xs/sheet:hidden" aria-hidden /> },
        { value: "loop", label: "Loop", icon: <Repeat className="size-4 @max-xs/sheet:hidden" aria-hidden /> },
      ]}
    />
  );
}

function ActivitySelect({ className }: { className?: string }) {
  const activity = useTrace((s) => s.activity);
  return (
    <div className={cn("relative", className)}>
      <select
        aria-label="Activity"
        value={activity}
        onChange={(e) => changeActivity(e.target.value as Activity)}
        className="btn appearance-none bg-transparent pr-8"
      >
        <option value="walk">Walk</option>
        <option value="run">Run</option>
        <option value="bike">Bike</option>
      </select>
      <ChevronDown className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2" aria-hidden />
    </div>
  );
}

function UndoRedo() {
  const canUndo = useTrace((s) => s.past.length > 0 || s.pending > 0);
  const canRedo = useTrace((s) => s.future.length > 0 && s.pending === 0);
  return (
    <>
      <Button icon aria-label="Undo" off={!canUndo} onClick={undo}>
        <Undo2 className="size-5" aria-hidden />
      </Button>
      <Button icon aria-label="Redo" off={!canRedo} onClick={redo}>
        <Redo2 className="size-5" aria-hidden />
      </Button>
    </>
  );
}

function FinishButtons({ className }: { className?: string }) {
  const open = useTrace((s) => s.segments.length > 0 && !isClosed(s.segments));
  if (!open) return null;
  return (
    <div className={cn("flex gap-2", className)}>
      <Button look="line" className="min-h-9 pointer-coarse:min-h-11" onClick={() => void backToStart()}>
        Back to start
      </Button>
      <Button look="line" className="min-h-9 pointer-coarse:min-h-11" onClick={() => void outAndBack()}>
        Return the same way
      </Button>
    </div>
  );
}

function MapButtons({ wide }: { wide: boolean }) {
  const map = useMap();
  const shared = useTrace((s) => s.view === "shared");
  return (
    <div
      className={cn(
        "map-buttons absolute z-10 flex flex-col gap-2",
        wide ? "right-4 bottom-14" : "right-3 bottom-[calc(var(--sheet-inset,0px)+2.75rem)]",
      )}
      data-covers="right"
    >
      <div className="panel flex flex-col">
        <Button icon aria-label="Show where I am" onClick={() => void locate()}>
          <LocateFixed className="size-5" aria-hidden />
        </Button>
        {wide && (
          <>
            <Button icon aria-label="Zoom in" onClick={() => map.zoomIn()}>
              <Plus className="size-5" aria-hidden />
            </Button>
            <Button icon aria-label="Zoom out" onClick={() => map.zoomOut()}>
              <Minus className="size-5" aria-hidden />
            </Button>
          </>
        )}
      </div>
      {!wide && !shared && (
        <div className="panel flex flex-col">
          <UndoRedo />
        </div>
      )}
    </div>
  );
}

/** Nothing on the map yet: say what to do, and help get to the right place. */
function Welcome({ compact }: { compact?: boolean }) {
  const mode = useTrace((s) => s.mode);
  const pin = useTrace((s) => s.pin);
  const touch = useTouch();
  // Read once: it's rewritten as soon as there's something new to keep.
  const [draft] = useState(() => {
    const hash = readDraft();
    // Having just cleared it, Undo is the way back.
    if (!hash || (useTrace.getState().past.length > 0 && isClaimed(hash))) return null;
    return { hash, route: fromHash(hash)! };
  });
  const units = useTrace((s) => s.units);
  const points = mode === "waypoint";
  const verb = touch ? "Tap" : "Click";

  return (
    <div className="space-y-3">
      <div>
        <h2 className={cn("font-bold", compact ? "text-base/6" : "text-xl/7")}>
          {points ? (pin ? `${verb} where to go next.` : `${verb} the map to start.`) : "Draw a line. We’ll fit it to the roads."}
        </h2>
        <p className="mt-0.5 text-sm font-medium text-ink-2">
          {points
            ? "Each point joins to the last by road or path. Drag the line to change it."
            : touch
              ? "One finger draws, two fingers move the map."
              : "Press and drag to draw. Hold Space to move the map, scroll to zoom."}
        </p>
      </div>
      {!compact && <SearchBox />}
      {!pin && (
        <div className="flex flex-wrap gap-2">
          <Button look="line" className="flex-[1_1_8.5rem]" onClick={() => void locate()}>
            <LocateFixed className="size-4" aria-hidden />
            Go to my location
          </Button>
          {compact && (
            <Button look="line" className="flex-[1_1_8.5rem]" popoverTarget="search">
              <Search className="size-4" aria-hidden />
              Find a place
            </Button>
          )}
        </div>
      )}
      {draft && !pin && (
        <Button
          look="line"
          className="w-full"
          onClick={() => {
            const { set, fitTo } = useTrace.getState();
            set({ segments: draft.route.segments, name: draft.route.name, activity: draft.route.activity, savedId: null });
            claim(draft.hash);
            fitTo(mergedLine(draft.route.segments));
          }}
        >
          Carry on with your last {formatDistance(totalDistance(draft.route.segments), units)} {units}
        </Button>
      )}
    </div>
  );
}

/** Someone else's route: look, take it, or make it yours. */
function SharedCard({ children }: { children?: React.ReactNode }) {
  const name = useTrace((s) => s.name);
  const activity = useTrace((s) => s.activity);
  const title = name || { walk: "A walk for you", run: "A run for you", bike: "A ride for you" }[activity];
  return (
    <div className="space-y-3">
      <div>
        <p className="text-[0.8125rem] font-medium text-ink-2">Shared route</p>
        <h2 className="text-xl/7 font-bold break-words">{title}</h2>
      </div>
      {children}
      <ShareActions />
      <div className="grid grid-cols-2 gap-2">
        <SaveButtons look="line" />
        <Button look="line" onClick={() => useTrace.getState().set({ view: "edit", mode: "waypoint" })}>
          Edit a copy
        </Button>
      </div>
      <Button className="w-full" onClick={startNew}>
        Make your own route
      </Button>
    </div>
  );
}

function NoticeBar() {
  const notice = useTrace((s) => s.notice);
  const dismiss = () => useTrace.getState().set({ notice: null });

  // Confirmations clear themselves; errors, and anything being read or used, stay.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!notice || notice.tone === "error" || held) return;
    const t = setTimeout(dismiss, 8000);
    return () => clearTimeout(t);
  }, [notice, held]);

  return (
    <div role={notice?.tone === "error" ? "alert" : "status"} className="pointer-events-none max-w-full">
      {notice && (
        <div
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          className={cn("panel pointer-events-auto flex items-center py-1 pr-1 pl-4 text-sm font-semibold", notice.tone === "error" && "text-error")}
        >
          <span className="py-1.5">{notice.text}</span>
          {notice.action && (
            <Button className="ml-2 text-course" onClick={notice.action.run}>
              {notice.action.label}
            </Button>
          )}
          <Button icon aria-label="Dismiss" onClick={dismiss} className="shrink-0">
            <X className="size-4" aria-hidden />
          </Button>
        </div>
      )}
    </div>
  );
}

/** Tells screen readers what the map shows everyone else. */
function Announcer() {
  const segments = useTrace((s) => s.segments);
  const pin = useTrace((s) => s.pin);
  const units = useTrace((s) => s.units);
  const activity = useTrace((s) => s.activity);
  const busy = useTrace((s) => s.pending > 0);
  const { profile } = useProfile();
  const text = useMemo(() => {
    if (busy) return "Finding roads";
    if (segments.length === 0) return pin ? "Start placed" : "";
    const m = totalDistance(segments);
    const climb = profile ? `, ${formatHeight(profile.gain, units)} of climb` : "";
    return `Route is ${formatDistance(m, units)} ${units === "km" ? "kilometres" : "miles"}, about ${formatDuration(estimateSeconds(m, activity))}${climb}`;
  }, [busy, segments, pin, units, activity, profile]);
  return (
    <p role="status" className="sr-only">
      {text}
    </p>
  );
}
