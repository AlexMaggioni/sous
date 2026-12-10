import type { Program } from "./api/contract.ts";

// One format per unit, the same everywhere. A later ticket brings back the other formats of
// a3294b40^'s format.ts when it calls them.

const PROGRAMS: Record<Program, string> = { claude: "Claude Code", codex: "Codex" };

/** A program as E's pages name it: Claude Code or Codex. */
export const programName = (program: Program): string => PROGRAMS[program];

/** A member that no agent file started, as its card names it: "a plain Claude Code session" or "a plain Codex session". */
export const plainSession = (program: Program): string => `a plain ${programName(program)} session`;

/** A member's model and effort, as a card shows them: "opus, high effort", with "the program's default model" when it sets none. */
export const modelText = (model: string | undefined, effort: string | undefined): string => [model ?? "the program's default model", effort === undefined ? undefined : `${effort} effort`].filter(Boolean).join(", ");

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 840ms, 12s, 4m 08s, 1h 12m: how long a gate's command took. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  if (ms < SEC) return `${Math.max(0, Math.round(ms))}ms`;
  const s = Math.round(ms / SEC);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${pad2(s % 60)}s`;
  return `${Math.floor(m / 60)}h ${pad2(m % 60)}m`;
}

/** The full date and time, for a hint: Mon, Nov 23, 2026, 14:05:09. */
export function formatFull(at: Date | number): string {
  return new Date(at).toLocaleString("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

/**
 * A schedule's minute, such as a next time or the minute a run fired for: 15:00 when it falls on
 * the day of `now` in local time, else its date before it, Dec 7, 09:00 (schedules DESIGN.md,
 * "Settled before the build"), with its year when that is not now's, Dec 5 2025, 09:15. A time it
 * can't read gives "".
 */
export function formatMinute(at: Date | number | string, now: Date | number = Date.now()): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return clock;
  const day = date.toLocaleDateString("en", { month: "short", day: "numeric" });
  return date.getFullYear() === today.getFullYear() ? `${day}, ${clock}` : `${day} ${date.getFullYear()}, ${clock}`;
}

/**
 * E's ago (app.js:11): just now, 3m ago, 6h ago, 2d ago. It floors the whole minutes, hours and
 * days, so 6h 50m reads "6h ago". Under a minute either way is just now. In the future: in 4m,
 * in 2h, in 1d.
 */
export function formatAgo(at: Date | number, now: Date | number = Date.now()): string {
  const d = new Date(now).getTime() - new Date(at).getTime();
  const span = Math.abs(d);
  if (span < MIN) return "just now";
  const words = span < HOUR ? `${Math.floor(span / MIN)}m` : span < DAY ? `${Math.floor(span / HOUR)}h` : `${Math.floor(span / DAY)}d`;
  return d < 0 ? `in ${words}` : `${words} ago`;
}

/**
 * `path` as E shows a path under the person's home folder: "~" and the rest. The home folder itself
 * is "~". A path outside it, one whose folder name only starts with the home's, or any path while
 * the home is unknown, "" or "/", shows whole. A trailing slash of `home` does not count.
 */
export function shortPath(path: string, home?: string): string {
  const base = (home ?? "").replace(/\/+$/, "");
  if (base === "") return path;
  if (path === base) return "~";
  return path.startsWith(`${base}/`) ? `~${path.slice(base.length)}` : path;
}
