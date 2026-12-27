import type { LngLat } from "@/types";
import { useTrace } from "@/lib/store";

/** Show where the person is; in Loop mode, start from there. */
export function locate(): Promise<void> {
  const { notify, set, flyTo } = useTrace.getState();
  const instead = {
    label: "Search instead",
    run: () => {
      set({ notice: null });
      document.getElementById("search")?.showPopover();
    },
  };
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) {
      notify("error", "This browser can't share your location.", instead);
      return resolve();
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const here: LngLat = [coords.longitude, coords.latitude];
        const { mode, segments } = useTrace.getState();
        set({ here, ...(mode === "loop" && segments.length === 0 ? { loopStart: here } : {}) });
        flyTo(here);
        resolve();
      },
      (err) => {
        notify(
          "error",
          err.code === err.PERMISSION_DENIED
            ? "Location is turned off for this site."
            : "Couldn't find your location.",
          instead,
        );
        resolve();
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}
