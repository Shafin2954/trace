"use client";

import { useSyncExternalStore } from "react";

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", notify);
      return () => m.removeEventListener("change", notify);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Room for toolbars along the top and a strip along the bottom. In rem, so
 *  very large text gets the phone layout, which wraps. */
export const useWide = () => useMedia("(min-width: 56rem) and (min-height: 32rem)");

export const useTouch = () => useMedia("(pointer: coarse)");
