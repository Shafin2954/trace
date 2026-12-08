"use client";

import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, LocateFixed, MapPin, Repeat, Shuffle, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/cn";
import { useTrace, profileFor } from "@/lib/store";
import { fetchRoute } from "@/lib/mapbox/client";
import { generateLoop } from "@/lib/loop/generate";
import { randomSeed } from "@/lib/random";
import { formatDistance } from "@/lib/geo/distance";
import { estimateSeconds, formatDuration } from "@/lib/pace";
import type { Activity, LngLat, Units } from "@/types";

const UNIT_M: Record<Units, number> = { km: 1000, mi: 1609.344 };

type Range = { min: number; max: number; step: number; presets: number[] };

/** Slider bounds and one-tap presets, in display units. */
const RANGES: Record<Units, Record<Activity, Range>> = {
  km: {
    walk: { min: 1, max: 30, step: 0.5, presets: [2, 3, 5, 8] },
    run: { min: 1, max: 42, step: 0.5, presets: [3, 5, 10, 21.1] },
    bike: { min: 5, max: 100, step: 1, presets: [15, 25, 40, 60] },
  },
  mi: {
    walk: { min: 0.5, max: 18, step: 0.25, presets: [1, 2, 3, 5] },
    run: { min: 0.5, max: 26.2, step: 0.25, presets: [2, 3.1, 6.2, 13.1] },
    bike: { min: 3, max: 62, step: 1, presets: [10, 15, 25, 40] },
  },
};

const TOLERANCE = 0.04;

type Result = { segId: string; distanceM: number; errorRatio: number; retrace: number };

const fmt = (v: number) => String(Number(v.toFixed(2)));

export default function LoopPanel() {
  const activity = useTrace((s) => s.activity);
  const units = useTrace((s) => s.units);
  const loopStart = useTrace((s) => s.loopStart);
  const loopTargetM = useTrace((s) => s.loopTargetM);
  const segments = useTrace((s) => s.segments);

  const [busy, setBusy] = useState<{ round: number; of: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const range = RANGES[units][activity];
  const unitM = UNIT_M[units];
  const value = Math.min(range.max, Math.max(range.min, loopTargetM / unitM));
  const targetM = value * unitM;
  // Only describe the loop while it's still the route on the map.
  const shown = result && segments.length === 1 && segments[0].id === result.segId ? result : null;

  async function generate() {
    if (!loopStart) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy({ round: 0, of: 1 });
    useTrace.setState({ isLoading: true, error: null });
    const profile = profileFor(activity);
    try {
      const loop = await generateLoop({
        start: loopStart,
        targetM,
        seed: randomSeed(),
        tolerance: TOLERANCE,
        route: (coords) => fetchRoute(coords, profile, ac.signal),
        onProgress: (round, of) => setBusy({ round, of }),
        signal: ac.signal,
      });
      const segId = `l${Date.now()}`;
      const store = useTrace.getState();
      store.setLoop({
        id: segId,
        mode: "loop",
        profile,
        rawCoords: loop.controlPoints,
        snappedCoords: loop.geometry,
        distanceM: loop.distanceM,
      });
      store.setLoopStart(loop.geometry[0]);
      store.fitTo(loop.geometry);
      setResult({ segId, distanceM: loop.distanceM, errorRatio: loop.errorRatio, retrace: loop.retrace });
    } catch (err) {
      if (!ac.signal.aborted) useTrace.setState({ error: (err as Error).message });
    } finally {
      if (abortRef.current === ac) {
        abortRef.current = null;
        setBusy(null);
        useTrace.setState({ isLoading: false });
      }
    }
  }

  function locate() {
    if (!("geolocation" in navigator)) {
      useTrace.setState({ error: "Location isn't available in this browser" });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p: LngLat = [pos.coords.longitude, pos.coords.latitude];
        useTrace.getState().setLoopStart(p);
        useTrace.getState().flyTo(p);
        setLocating(false);
      },
      () => {
        useTrace.setState({ error: "Couldn't get your location" });
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  return (
    <section className="space-y-3 rounded-xl border border-cyan-200/70 bg-cyan-50/50 p-3 dark:border-cyan-900/60 dark:bg-cyan-950/20">
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <label
            htmlFor="loop-target"
            className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400"
          >
            Loop distance
          </label>
          <div className="text-sm font-semibold tabular-nums">
            {fmt(value)} <span className="text-xs font-medium text-zinc-500">{units}</span>
            <span className="ml-1.5 text-[11px] font-normal text-zinc-500">
              ≈ {formatDuration(estimateSeconds(targetM, activity))}
            </span>
          </div>
        </div>
        <input
          id="loop-target"
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          onChange={(e) => useTrace.getState().setLoopTargetM(Number(e.target.value) * unitM)}
          className="w-full accent-cyan-500"
        />
        <div className="flex gap-1">
          {range.presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => useTrace.getState().setLoopTargetM(p * unitM)}
              className={cn(
                "flex-1 rounded-md px-1.5 py-1 text-[11px] font-medium tabular-nums transition",
                Math.abs(value - p) < 1e-6
                  ? "bg-cyan-500 text-white"
                  : "bg-white text-zinc-600 hover:bg-zinc-100 dark:bg-zinc-800/70 dark:text-zinc-300 dark:hover:bg-zinc-700",
              )}
            >
              {fmt(p)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 text-[11px]">
        <MapPin className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
        <span className="min-w-0 flex-1 truncate tabular-nums text-zinc-600 dark:text-zinc-300">
          {loopStart ? `${loopStart[1].toFixed(5)}, ${loopStart[0].toFixed(5)}` : "Click the map to set a start"}
        </span>
        <button
          type="button"
          onClick={locate}
          disabled={locating}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 font-medium text-cyan-700 hover:bg-cyan-100 disabled:opacity-50 dark:text-cyan-300 dark:hover:bg-cyan-900/40"
        >
          {locating ? <LoaderCircle className="h-3 w-3 animate-spin" /> : <LocateFixed className="h-3 w-3" />}
          My location
        </button>
      </div>

      <button
        type="button"
        onClick={generate}
        disabled={!loopStart || busy !== null}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-cyan-600 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? (
          <>
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            {busy.round <= 1 ? "Exploring directions…" : `Fine-tuning distance (${busy.round - 1}/${busy.of - 1})…`}
          </>
        ) : shown ? (
          <>
            <Shuffle className="h-3.5 w-3.5" /> Try another loop
          </>
        ) : (
          <>
            <Repeat className="h-3.5 w-3.5" /> Generate {fmt(value)} {units} loop
          </>
        )}
      </button>

      {shown && <LoopSummary result={shown} units={units} />}
    </section>
  );
}

function LoopSummary({ result, units }: { result: Result; units: Units }) {
  const onTarget = Math.abs(result.errorRatio) <= TOLERANCE;
  const pct = Math.round(Math.abs(result.errorRatio) * 100);
  const retraceM = result.retrace * result.distanceM;
  return (
    <div className="space-y-1 text-[11px] leading-snug">
      {onTarget ? (
        <div className="flex items-start gap-1.5 text-emerald-700 dark:text-emerald-400">
          <Check className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            {formatDistance(result.distanceM, units)} {units} loop, within {Math.max(1, pct)}% of your target.
          </span>
        </div>
      ) : (
        <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            Closest loop found is {formatDistance(result.distanceM, units)} {units} ({pct}%{" "}
            {result.errorRatio < 0 ? "short" : "long"}). Try another, or move the start.
          </span>
        </div>
      )}
      {result.retrace >= 0.1 && (
        <div className="pl-5 text-zinc-500 dark:text-zinc-400">
          Includes {formatDistance(retraceM, units)} {units} of out-and-back.
        </div>
      )}
    </div>
  );
}
