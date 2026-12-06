import { readStored, store } from "../storage.ts";

// The last page of each sidebar mode, so the Run and Build switch goes back to it. This browser
// keeps them through storage.ts.

/** The sidebar's two modes. Build holds the workflow, agent, skill and MCP pages. Run holds the rest. */
export type Mode = "run" | "build";

const KEYS: Record<Mode, string> = { run: "sous.lastRun", build: "sous.lastBuild" };
const FIRST: Record<Mode, string> = { run: "/", build: "/workflows" };

/** The mode a path belongs to. */
export function modeOf(path: string): Mode {
  return /^\/(workflows|agents|skills|mcp)(\/|\?|#|$)/.test(path) ? "build" : "run";
}

/** The last page of `mode` the person saw, the full path with its search, else the mode's first page. */
export function lastPage(mode: Mode): string {
  return readStored(KEYS[mode]) ?? FIRST[mode];
}

/** Keeps `href`, a path with its search, as the last page of its mode. */
export function rememberPage(href: string): void {
  store(KEYS[modeOf(href)], href);
}
