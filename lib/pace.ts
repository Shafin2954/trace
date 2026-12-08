import type { Activity } from "@/types";

/** Easy, conversational speeds: a planning estimate, not a race prediction. */
export const SPEED_KMH: Record<Activity, number> = { walk: 5, run: 10, bike: 20 };

export function estimateSeconds(meters: number, activity: Activity): number {
  return (meters / 1000 / SPEED_KMH[activity]) * 3600;
}

export function formatDuration(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
