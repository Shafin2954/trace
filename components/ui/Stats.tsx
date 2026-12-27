"use client";

import { useMemo, useRef } from "react";
import { cn } from "@/lib/cn";
import { useTrace } from "@/lib/store";
import { mergedLine, totalDistance } from "@/lib/route/edit";
import { formatDistance, formatHeight, METERS } from "@/lib/geo/distance";
import type { ElevationPoint, ElevationProfile } from "@/lib/geo/elevation";
import { estimateSeconds, formatDuration } from "@/lib/pace";
import type { Units } from "@/types";

/** The profile for the route on screen, or null while it's loading or unavailable. */
export function useProfile(): { profile: ElevationProfile | null; loading: boolean } {
  const segments = useTrace((s) => s.segments);
  const elevation = useTrace((s) => s.elevation);
  const current = elevation?.line === mergedLine(segments);
  return { profile: current ? elevation!.profile : null, loading: segments.length > 0 && !current };
}

function pointNear(points: ElevationPoint[], dist: number): ElevationPoint {
  const last = points[points.length - 1];
  return points[Math.round((Math.min(dist, last.dist) / (last.dist || 1)) * (points.length - 1))];
}

export function Stats({ compact }: { compact?: boolean }) {
  const segments = useTrace((s) => s.segments);
  const activity = useTrace((s) => s.activity);
  const units = useTrace((s) => s.units);
  const busy = useTrace((s) => s.pending > 0);
  const hoverDist = useTrace((s) => s.hoverDist);
  const { profile, loading } = useProfile();
  const meters = useMemo(() => totalDistance(segments), [segments]);
  const scrub = hoverDist !== null && profile ? pointNear(profile.points, hoverDist) : null;

  return (
    <div className={cn("flex flex-wrap items-end gap-x-6 gap-y-1 tabular-nums transition-opacity", compact && "gap-x-4", busy && "opacity-50")}>
      <p className={cn("font-bold leading-none tracking-tight", compact ? "text-4xl" : "text-[2.75rem]")}>
        {formatDistance(scrub ? scrub.dist : meters, units)}
        <span className="ml-1 text-lg font-semibold tracking-normal">{units}</span>
      </p>
      {scrub ? (
        <Stat value={formatHeight(scrub.ele, units)} label="height here" />
      ) : (
        <>
          <Stat value={formatDuration(estimateSeconds(meters, activity))} label={`easy ${activity === "bike" ? "ride" : activity}`} />
          <Stat value={profile ? formatHeight(profile.gain, units) : loading ? "…" : "–"} label="climb" />
        </>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <p className="whitespace-nowrap">
      <span className="block text-lg/6 font-semibold">{value}</span>
      <span className="block text-[0.8125rem]/[1.125rem] font-medium text-ink-2">{label}</span>
    </p>
  );
}

const H = 100;
/** Anything flatter than this is drawn flat, not stretched to fill the box. */
const MIN_RANGE_M = 40;

export function Profile({ className }: { className?: string }) {
  const units = useTrace((s) => s.units);
  const hoverDist = useTrace((s) => s.hoverDist);
  const { profile, loading } = useProfile();
  const ref = useRef<HTMLDivElement>(null);

  const shape = useMemo(() => {
    if (!profile || profile.points.length < 2) return null;
    const total = profile.points[profile.points.length - 1].dist || 1;
    const range = Math.max(MIN_RANGE_M, profile.max - profile.min);
    const y = (ele: number) => H - 4 - ((ele - profile.min) / range) * (H - 10);
    // A long route has far more heights than the chart has pixels.
    const every = Math.ceil(profile.points.length / 800);
    const line = profile.points.filter((_, i, all) => i % every === 0 || i === all.length - 1).map((p, i) => `${i ? "L" : "M"}${((p.dist / total) * 1000).toFixed(1)} ${y(p.ele).toFixed(1)}`).join("");
    return { total, top: y(profile.max), line, area: `${line}L1000 ${H}L0 ${H}Z` };
  }, [profile]);

  if (!profile || !shape) {
    return (
      <div className={cn("grid place-items-center text-[0.8125rem] font-medium text-ink-2", className)}>
        {loading ? "Measuring the hills…" : "Height data isn't available here."}
      </div>
    );
  }

  const { set } = useTrace.getState();
  const scrubTo = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    set({ hoverDist: Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * shape.total });
  };
  const here = pointNear(profile.points, hoverDist ?? 0);
  const at = hoverDist === null ? null : (hoverDist / shape.total) * 100;

  return (
    <div className={cn("flex min-w-0 gap-2", className)}>
      <div className="flex flex-col justify-between text-right text-[0.8125rem]/none font-medium tabular-nums text-ink-2">
        {/* Level with the summit, but never on top of the lower label. */}
        <span className="relative" style={{ top: `calc(min(${shape.top}%, 100% - 2.25rem) - 0.25rem)` }}>{formatHeight(profile.max, units)}</span>
        <span>{formatHeight(profile.min, units)}</span>
      </div>
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="Elevation along the route"
        aria-valuemin={0}
        aria-valuemax={Math.round(shape.total)}
        aria-valuenow={Math.round(hoverDist ?? 0)}
        aria-valuetext={spoken(here, units)}
        className="relative min-w-0 flex-1 cursor-crosshair touch-pan-y"
        onPointerDown={(e) => scrubTo(e.clientX)}
        onPointerMove={(e) => scrubTo(e.clientX)}
        onPointerLeave={() => set({ hoverDist: null })}
        onBlur={() => set({ hoverDist: null })}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 10, PageDown: -10 }[e.key];
          const jump = { Home: 0, End: shape.total }[e.key];
          if (e.key === "Escape") return set({ hoverDist: null });
          if (step === undefined && jump === undefined) return;
          e.preventDefault();
          const next = jump ?? (hoverDist ?? 0) + (step! * shape.total) / 100;
          set({ hoverDist: Math.max(0, Math.min(shape.total, next)) });
        }}
      >
        <svg viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
          <path d={shape.area} className="fill-contour-fill" />
          <path d={shape.line} className="fill-none stroke-contour" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </svg>
        {at !== null && <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-course" style={{ left: `${at}%` }} />}
      </div>
    </div>
  );
}

const spoken = (p: ElevationPoint, units: Units) =>
  `${(p.dist / METERS[units]).toFixed(1)} ${units === "km" ? "kilometres" : "miles"} in, height ${formatHeight(p.ele, units)}`;
