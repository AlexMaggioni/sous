import { useSyncExternalStore } from "react";

/** E's phone width, the query of style.css's (max-width: 760px) blocks. */
export const PHONE = "(max-width: 760px)";

/** Whether the media query matches, read again when it changes. False where the browser has no matchMedia. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    () => window.matchMedia?.(query).matches ?? false,
  );
}
