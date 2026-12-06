import { readStored, store } from "../storage.ts";

// The sidebar's choices: the last page of each mode, so the Run and Build switch goes back to it,
// how the runs group, which projects are folded, and whether the sidebar is hidden above 760 wide.
// This browser keeps them through storage.ts, so a browser whose storage throws keeps none of them
// and reads the defaults.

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

/** How the sidebar groups the runs: by their project, or by Needs you, Running and Finished. */
export type GroupBy = "project" | "status";

const GROUP_BY = "sous.groupBy";
const FOLDED = "sous.folded";

/** How the sidebar groups the runs, project when nothing is kept. */
export function readGroupBy(): GroupBy {
  return readStored(GROUP_BY) === "status" ? "status" : "project";
}

export function keepGroupBy(by: GroupBy): void {
  store(GROUP_BY, by);
}

/** The dirs of the folded projects, none when nothing is kept or the kept value is not a list of strings. */
export function readFolded(): string[] {
  try {
    const list: unknown = JSON.parse(readStored(FOLDED) ?? "[]");
    return Array.isArray(list) ? list.filter((dir): dir is string => typeof dir === "string") : [];
  } catch {
    return [];
  }
}

export function keepFolded(dirs: string[]): void {
  store(FOLDED, JSON.stringify(dirs));
}

const SIDE_HIDDEN = "sous.sideHidden";

/** Whether the person hid the sidebar above 760 wide. False when nothing is kept or storage throws. */
export function readSideHidden(): boolean {
  return readStored(SIDE_HIDDEN) === "hidden";
}

/** Keeps whether the sidebar is hidden. Showing it forgets the key, as shown is the default. */
export function keepSideHidden(hidden: boolean): void {
  store(SIDE_HIDDEN, hidden ? "hidden" : undefined);
}
