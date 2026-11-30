// How a step's activity reads: five or more tool calls in a row fold into one line that names
// them, such as "7 tool calls: Read 4, Bash 3". The lines of a subagent the program started go
// together under it, where its first line came. Pure, so the tests check it without a page.
import type { Activity } from "../../api/contract.ts";
import { plural } from "../../format.ts";

/** One line of the activity, a run of tool calls folded into one, or the lines of one subagent. */
export type ActivityItem = { t: "line"; line: Activity } | { t: "tools"; lines: Activity[]; calls: number; summary: string } | { t: "subagent"; id: string; items: ActivityItem[] };

/** A run this long or longer folds. */
const FOLD_AT = 5;

const isTool = (line: Activity) => line.kind === "tool" || line.kind === "tool-result";

/** "Read 4, Bash 3", by count, then by first use. */
function toolCounts(lines: Activity[]): string {
  const counts = new Map<string, number>();
  for (const line of lines) if (line.kind === "tool") counts.set(line.tool ?? "tool", (counts.get(line.tool ?? "tool") ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} ${n}`)
    .join(", ");
}

/**
 * The lines to show, oldest first, without the prompt, which has its own part. A tool call and
 * its result count as one call. The last run of a live step stays open, so new calls show as
 * they come. Each subagent's lines fold the same way, in one item at the place of its first line.
 */
export function foldActivity(activity: readonly Activity[], live: boolean): ActivityItem[] {
  const out: ActivityItem[] = [];
  const groups = new Map<string, Activity[]>();
  let own: Activity[] = [];
  for (const line of activity) {
    if (line.kind === "prompt") continue;
    if (line.subagent === undefined) own.push(line);
    else if (groups.has(line.subagent)) groups.get(line.subagent)!.push(line);
    else {
      out.push(...foldRuns(own, false), { t: "subagent", id: line.subagent, items: [] });
      groups.set(line.subagent, [line]);
      own = [];
    }
  }
  out.push(...foldRuns(own, live));
  return out.map((item) => (item.t === "subagent" ? { ...item, items: foldRuns(groups.get(item.id)!, live) } : item));
}

/** Lines in order, with each run of five or more tool calls folded, except a live feed's last. */
function foldRuns(lines: readonly Activity[], live: boolean): ActivityItem[] {
  const out: ActivityItem[] = [];
  let i = 0;
  while (i < lines.length) {
    let j = i;
    while (j < lines.length && isTool(lines[j]!)) j++;
    if (j === i) {
      out.push({ t: "line", line: lines[i]! });
      i++;
      continue;
    }
    const run = lines.slice(i, j);
    const calls = run.filter((line) => line.kind === "tool").length;
    const tail = j === lines.length && live;
    if (calls >= FOLD_AT && !tail) out.push({ t: "tools", lines: run, calls, summary: `${plural(calls, "tool call")}: ${toolCounts(run)}` });
    else for (const line of run) out.push({ t: "line", line });
    i = j;
  }
  return out;
}

/** How many lines an item shows: one, or for a subagent's group each line of its items. */
export const linesOf = (item: ActivityItem): number => (item.t === "subagent" ? item.items.reduce((sum, inner) => sum + linesOf(inner), 0) : 1);

/** The items without their first `skip` lines. A group cut in two keeps its name and its last lines. */
export function skipLines(items: readonly ActivityItem[], skip: number): ActivityItem[] {
  const out: ActivityItem[] = [];
  let left = skip;
  for (const item of items) {
    const lines = linesOf(item);
    if (left >= lines) left -= lines;
    else if (left > 0 && item.t === "subagent") {
      out.push({ ...item, items: skipLines(item.items, left) });
      left = 0;
    } else out.push(item);
  }
  return out;
}
