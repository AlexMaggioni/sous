import { vi } from "vitest";

/** A window this many pixels wide: matchMedia answers min-width and max-width queries for it. */
export function windowOf(width: number): void {
  vi.stubGlobal("matchMedia", (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    const max = /max-width:\s*(\d+)px/.exec(query);
    const matches = (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false };
  });
}

/**
 * Makes the browser say it runs on `platform`, such as "MacIntel" or "Linux x86_64", through
 * navigator.platform, and gives the undo. jsdom's own platform is the empty string.
 */
export function platformOf(platform: string): () => void {
  Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
  return () => {
    delete (navigator as { platform?: string }).platform;
  };
}
