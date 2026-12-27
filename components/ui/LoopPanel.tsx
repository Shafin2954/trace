"use client";

import { useState } from "react";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { Button } from "./controls";
import { cn } from "@/lib/cn";
import { currentLoops, loopsAreOld, useTrace, type LoopOption } from "@/lib/store";
import { cancelPending, findLoops, pickLoop } from "@/lib/route/engine";
import { formatDistance, formatHeight, METERS } from "@/lib/geo/distance";
import { estimateSeconds, formatDuration } from "@/lib/pace";
import { locate } from "@/lib/locate";
import type { Activity, Units } from "@/types";

type Range = { min: number; max: number; step: number; presets: number[] };

const RANGES: Record<Units, Record<Activity, Range>> = {
  km: {
    walk: { min: 1, max: 40, step: 0.5, presets: [3, 5, 8, 10] },
    run: { min: 1, max: 50, step: 0.5, presets: [3, 5, 10, 21.1] },
    bike: { min: 5, max: 150, step: 5, presets: [20, 40, 60, 100] },
  },
  mi: {
    walk: { min: 0.5, max: 25, step: 0.5, presets: [2, 3, 5, 6] },
    run: { min: 0.5, max: 31, step: 0.5, presets: [2, 3.1, 6.2, 13.1] },
    bike: { min: 3, max: 100, step: 5, presets: [10, 25, 40, 62] },
  },
};

const show = (v: number) => String(Number(v.toFixed(1)));

export default function LoopPanel({ compact }: { compact?: boolean }) {
  const activity = useTrace((s) => s.activity);
  const units = useTrace((s) => s.units);
  const targetM = useTrace((s) => s.loopTargetM);
  const loopStart = useTrace((s) => s.loopStart);
  const progress = useTrace((s) => s.loopProgress);
  const loops = useTrace(currentLoops);
  const [typed, setTyped] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // On a phone, once there are loops to compare, the map matters more than the controls.
  const [adjusting, setAdjusting] = useState(false);
  const folded = compact && loops !== null && !progress && !adjusting;

  const oldStart = useTrace((s) => loopsAreOld(s).start);
  const oldDistance = useTrace((s) => loopsAreOld(s).distance);
  const old = oldStart || oldDistance;

  const range = RANGES[units][activity];
  const clamp = (v: number) => Math.min(range.max, Math.max(range.min, v));
  const value = clamp(targetM / METERS[units]);
  const setValue = (v: number) => {
    setTyped(null);
    useTrace.getState().set({ loopTargetM: clamp(v) * METERS[units] });
  };
  const nudge = (dir: 1 | -1) => setValue((dir > 0 ? Math.floor(value / range.step + 1.001) : Math.ceil(value / range.step - 1.001)) * range.step);

  async function find() {
    if (!loopStart) {
      setLocating(true);
      await locate();
      setLocating(false);
      return;
    }
    setTyped(null);
    await findLoops(value * METERS[units]);
    setAdjusting(false);
  }

  if (folded) {
    return (
      <section aria-label="Loop" className="space-y-2">
        <LoopList options={loops.options} picked={loops.picked} units={units} old={old} activity={activity} />
        <div className="grid grid-cols-2 gap-2">
          <Button look={old ? "primary" : "line"} onClick={() => void find()}>
            {old ? "Find from here" : "Find others"}
          </Button>
          <Button look="line" onClick={() => setAdjusting(true)}>
            Change {show(value)} {units}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Loop" className="space-y-3">
      <div className="flex items-center gap-2">
        <Button look="line" icon aria-label={`Shorter by ${range.step} ${units}`} off={value <= range.min} onClick={() => nudge(-1)}>
          <Minus className="size-4" aria-hidden />
        </Button>
        <label className="flex min-w-0 flex-1 flex-wrap items-baseline justify-center gap-1">
          <span className="sr-only">Loop distance in {units === "km" ? "kilometres" : "miles"}</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            value={typed ?? show(value)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setTyped(e.target.value);
              // Too big or too small becomes the nearest distance on offer: the button says which.
              const v = Number(e.target.value.replace(",", "."));
              if (v > 0) useTrace.getState().set({ loopTargetM: clamp(v) * METERS[units] });
            }}
            onBlur={() => setTyped(null)}
            onKeyDown={(e) => e.key === "Enter" && loopStart && void find()}
            style={{ width: `${Math.max(1, (typed ?? show(value)).length) + 0.3}ch` }}
            className="min-h-11 max-w-[5ch] min-w-11 rounded-control bg-transparent text-right text-4xl leading-none font-bold tabular-nums"
          />
          <span aria-hidden className="text-lg font-semibold">
            {units}
          </span>
          <span className="ml-1 text-[0.8125rem] font-medium whitespace-nowrap text-ink-2">
            {formatDuration(estimateSeconds(value * METERS[units], activity))}
          </span>
        </label>
        <Button look="line" icon aria-label={`Longer by ${range.step} ${units}`} off={value >= range.max} onClick={() => nudge(1)}>
          <Plus className="size-4" aria-hidden />
        </Button>
      </div>

      <div role="group" aria-label="Common distances" className="grid grid-cols-4 gap-1">
        {range.presets.map((p) => {
          const on = Math.abs(value - p) < 0.05;
          return (
            <button
              key={p}
              type="button"
              aria-pressed={on}
              onClick={() => setValue(p)}
              className={cn("btn tabular-nums", on ? "bg-tint shadow-[inset_0_0_0_2px_var(--course)]" : "btn-line")}
            >
              {show(p)}
            </button>
          );
        })}
      </div>

      {progress ? (
        <Button look="line" className="w-full" onClick={() => cancelPending()}>
          {progress.round <= 1 ? "Looking in every direction…" : "Getting the distance right…"}
          <span className="text-ink-2">Stop</span>
        </Button>
      ) : (
        <Button look="primary" className="w-full" off={locating} onClick={() => void find()}>
          {!loopStart && <LocateFixed className="size-4" aria-hidden />}
          {!loopStart
            ? locating
              ? "Finding you…"
              : "Start from my location"
            : !loops || oldDistance
              ? `Find ${show(value)} ${units} loops`
              : oldStart
                ? "Find loops from here"
                : "Find other loops"}
        </Button>
      )}

      {loops ? (
        <LoopList options={loops.options} picked={loops.picked} units={units} old={old} />
      ) : (
        <p className="text-[0.8125rem]/[1.125rem] font-medium text-ink-2">
          {loopStart ? "Tap the map to start somewhere else." : "Or tap the map where you want to start."}
        </p>
      )}
    </section>
  );
}

type ListProps = {
  options: LoopOption[];
  picked: number;
  units: Units;
  /** The start or distance has changed since these were found. */
  old: boolean;
  /** Adds how long each takes, for where the stats strip isn't showing. */
  activity?: Activity;
};

function LoopList({ options, picked, units, old, activity }: ListProps) {
  return (
    <ul aria-label={old ? "Loops found earlier" : "Loops found"} className={cn("space-y-1", old && "opacity-60")}>
      {options.map((o, i) => (
        <li key={i}>
          <button
            type="button"
            aria-pressed={i === picked}
            onClick={() => pickLoop(i)}
            className={cn(
              "flex min-h-11 w-full flex-wrap content-center items-baseline gap-x-3 rounded-control px-3 py-2 text-left text-sm tabular-nums",
              i === picked ? "bg-tint shadow-[inset_4px_0_0_var(--course)]" : "hover:bg-well",
            )}
          >
            <span className="font-bold">
              {formatDistance(o.distanceM, units)} {units}
            </span>
            {activity && <span className="font-medium">{formatDuration(estimateSeconds(o.distanceM, activity))}</span>}
            <span className="font-medium">{o.climbM === null ? "" : `${formatHeight(o.climbM, units)} climb`}</span>
            <span className="font-medium text-ink-2">{caveat(o, units)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Only what might put someone off: missing the target, or repeating itself. */
function caveat(o: LoopOption, units: Units): string {
  const out = [];
  const off = Math.round(Math.abs(o.errorRatio) * 100);
  if (off > 4) out.push(`${off}% ${o.errorRatio < 0 ? "short" : "long"}`);
  if (o.retrace >= 0.1) out.push(`${formatDistance(o.retrace * o.distanceM, units)} ${units} repeated`);
  return out.join(", ");
}
