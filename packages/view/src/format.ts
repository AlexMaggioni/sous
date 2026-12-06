import type { Program } from "./api/contract.ts";

// One format per unit, the same everywhere. A later ticket brings back the other formats of
// a3294b40^'s format.ts when it calls them.

const PROGRAMS: Record<Program, string> = { claude: "Claude Code", codex: "Codex" };

/** A program as E's pages name it: Claude Code or Codex. */
export const programName = (program: Program): string => PROGRAMS[program];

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

/** Nov 23. */
function formatDate(at: Date | number): string {
  return new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" });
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

/** just now, 3m ago, 5h ago, then the date past a day. In the future: in 4m, in 2h. */
export function formatAgo(at: Date | number, now: Date | number = Date.now()): string {
  const d = new Date(now).getTime() - new Date(at).getTime();
  if (d < -45 * SEC) {
    if (-d < HOUR) return `in ${Math.round(-d / MIN)}m`;
    if (-d < DAY) return `in ${Math.round(-d / HOUR)}h`;
    return formatDate(at);
  }
  if (d < 45 * SEC) return "just now";
  if (d < HOUR) return `${Math.round(d / MIN)}m ago`;
  if (d < DAY) return `${Math.round(d / HOUR)}h ago`;
  return formatDate(at);
}
