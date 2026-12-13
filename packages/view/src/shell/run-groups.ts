import type { Project, RunRow } from "@sous-run/sdk";
import type { GroupBy } from "./prefs.ts";

// E's sideRuns: the sidebar's runs, by project or by status. A run that waits for the person
// comes first, then a running run, then the rest, and runs of one rank go by age, youngest first.

/** A group of the sidebar's runs: a project, or Needs you, Running or Finished. */
export interface RunGroup {
  key: string; // the project's dir, or needs, running or finished
  title: string; // the project's name, or the status group's
  runs: RunRow[]; // every run of the group, in the order the sidebar lists them
  waiting: number; // how many runs of the group need the person. They come first in runs.
  folded: boolean; // whether its fold key is in the folded list. A folded group shows none of its runs.
}

/** The statuses of a run that is not at rest. */
const LIVE = new Set<string>(["queued", "running", "waiting"]);

/**
 * True when the run waits for the person: it runs or waits, and a question or an approval is open.
 * A run at rest needs no one, even with a question left open (view decision 67).
 */
export const needsYou = (run: RunRow): boolean => LIVE.has(run.status) && run.waits.length > 0;

/** The key that folds a group in the folded list: a project's dir, or status:<key> for a status group. */
export function foldKey(by: GroupBy, key: string): string {
  return by === "project" ? key : `status:${key}`;
}

const MIN = 60_000;

/** E's rank: 0 for a run that needs the person, 1 for a run at work, 2 for the rest. */
function rank(run: RunRow): number {
  return needsYou(run) ? 0 : LIVE.has(run.status) ? 1 : 2;
}

/** The time of the run's oldest wait, or NaN when no wait says when it began. */
const oldestWait = (run: RunRow): number => Math.min(...run.waits.map((wait) => Date.parse(wait.since)).filter(Number.isFinite));

/**
 * The whole minutes before `now` of the run's oldest wait while it needs the person, else of its
 * start while it has not ended, else of its end.
 */
export function ageOf(run: RunRow, now: number): number {
  const rest = rank(run) === 2;
  const waited = rank(run) === 0 ? oldestWait(run) : NaN;
  const at = Number.isFinite(waited) ? waited : Date.parse(run.endedAt !== undefined && rest ? run.endedAt : run.createdAt);
  return Math.max(0, Math.floor((now - at) / MIN));
}

/** E's shortAge of minutes: now, 12m, 3h. */
export function shortAge(minutes: number): string {
  return minutes < 1 ? "now" : minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`;
}

/** The runs in E's order: by rank, then by age. Runs of one age keep the order they came in. */
function sorted(runs: RunRow[], now: number): RunRow[] {
  return runs.map((run) => ({ run, rank: rank(run), age: ageOf(run, now) })).sort((a, b) => a.rank - b.rank || a.age - b.age).map(({ run }) => run);
}

/** The name of a project folder: its last part. */
export const folderName = (dir: string): string => dir.replace(/\/+$/, "").split("/").pop() || dir;

/**
 * The sidebar's groups of `runs`, with no empty group. By project, each project is a group keyed
 * by its dir and titled by its name, in the order of `projects` (GET /projects), then any other
 * project of a run in the order its first run comes. By status, the groups are Needs you, Running
 * and Finished. A group whose foldKey is in `folded` is folded.
 */
export function groupRuns(runs: RunRow[], projects: Project[], by: GroupBy, folded: string[], now: number): RunGroup[] {
  const group = (key: string, title: string, list: RunRow[]): RunGroup => {
    const ordered = sorted(list, now);
    const waiting = ordered.filter((run) => rank(run) === 0).length;
    return { key, title, runs: ordered, waiting, folded: folded.includes(foldKey(by, key)) };
  };
  let groups: RunGroup[];
  if (by === "project") {
    const known = new Map<string, string>(projects.map((project) => [project.dir, project.name]));
    for (const run of runs) if (!known.has(run.project)) known.set(run.project, folderName(run.project));
    groups = [...known].map(([dir, name]) =>
      group(
        dir,
        name,
        runs.filter((run) => run.project === dir),
      ),
    );
  } else {
    groups = [
      group("needs", "Needs you", runs.filter((run) => rank(run) === 0)),
      group("running", "Running", runs.filter((run) => rank(run) === 1)),
      group("finished", "Finished", runs.filter((run) => rank(run) === 2)),
    ];
  }
  return groups.filter((one) => one.runs.length > 0);
}
