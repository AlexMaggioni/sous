// Recovery (design 9.5), carried from sous 0.2.0's packages/cli/src/recovery.ts. Each look of the server's
// timer resumes a run that an earlier look saw running and that it now finds interrupted, at most
// three times, a minute apart. <home>/recovery.json keeps the runs it saw and how often it resumed
// each, so the list lasts across a restart of the server or of the machine. A run stopped with
// sous stop stays stopped, since only an interrupted run resumes.
//
// It reads and writes files only through store.ts and events.ts. recovery.json changes only under
// the lock <home>/recovery.lock.

import { join } from "node:path";
import { Problem } from "./errors.js";
import { appendEvents } from "./events.js";
import type { HomePaths } from "./home.js";
import { lockFile } from "./lock.js";
import { shownStatus } from "./runs.js";
import { listRuns, readJson, readRecord, runPaths, writeJson } from "./store.js";

/** The most times recovery resumes a run. */
const BOUND = 3;
/** The least time between two resumes of a run. */
const WAIT_MS = 60_000;

/** The data of recovery.json. */
interface Data {
  /** The runs the last look saw running, and the interrupted ones it may still resume. */
  seen: string[];
  /** For each run recovery resumed, how often, and the look's now at the last resume, as an ISO time. */
  resumes: Record<string, { count: number; last: string }>;
}

/** One run to resume, and its count after this look's resume. */
type Due = { id: string; count: number };

const dataFile = (home: HomePaths) => join(home.home, "recovery.json");
const lockPath = (home: HomePaths) => join(home.home, "recovery.lock");

/**
 * Recovery at the look's `now`. Step 1, under the lock: it decides which seen runs to resume and
 * writes recovery.json when it changed. Step 2, with the lock let go: for each of them that is still
 * interrupted, the note with its count, then `resume(id)`. Each run has its own catch, and a resume
 * that throws adds a note with its message. A recovery.json that cannot be read throws a Problem.
 */
export async function recover(home: HomePaths, now: Date, resume: (id: string) => Promise<void>): Promise<void> {
  const due = lockFile(lockPath(home), "recovery", () => decide(home, now));
  for (const { id, count } of due) {
    const run = runPaths(home, id);
    try {
      const record = readRecord(run);
      // A sous stop since step 1 wins.
      if (!record || shownStatus(record) !== "interrupted") continue;
      note(home, id, `The run's worker stopped, so sous resumed the run (${count} of ${BOUND}).`);
      await resume(id);
    } catch (error) {
      noteSafely(home, id, `sous could not resume the run: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

/**
 * Step 1: the runs to resume now, from recovery.json and the status of each run. A seen run that is
 * interrupted, with fewer than three resumes and none in the last minute, or a last that does not
 * parse, takes one. A seen run that is interrupted after its third gets the stop note and leaves
 * seen. Seen becomes the runs running now, the seen ones still interrupted with resumes left, and the
 * ones to resume. Resumes keeps only runs that are running or interrupted.
 */
function decide(home: HomePaths, now: Date): Due[] {
  const read = readData(home);
  const old = read ?? { seen: [], resumes: {} };
  const status = new Map(listRuns(home).map((record) => [record.id, shownStatus(record)]));
  const resumes: Data["resumes"] = {};
  for (const [id, entry] of Object.entries(old.resumes)) {
    const shown = status.get(id);
    if (shown === "running" || shown === "interrupted") resumes[id] = { ...entry };
  }
  const due: Due[] = [];
  const stops: string[] = [];
  const seen = new Set([...status].flatMap(([id, shown]) => (shown === "running" ? [id] : [])));
  for (const id of [...old.seen].sort()) {
    if (status.get(id) !== "interrupted") continue;
    const entry = resumes[id];
    const count = entry?.count ?? 0;
    if (count >= BOUND) {
      stops.push(id);
      continue;
    }
    seen.add(id);
    // A last that does not parse counts as due, so a hand-edited file cannot hold a run for good.
    if (entry && now.getTime() - Date.parse(entry.last) < WAIT_MS) continue;
    resumes[id] = { count: count + 1, last: now.toISOString() };
    due.push({ id, count: count + 1 });
  }
  const data = { ...read, seen: [...seen].sort(), resumes };
  if (JSON.stringify(data) !== JSON.stringify({ ...read, ...old })) writeJson(dataFile(home), data);
  for (const id of stops) noteSafely(home, id, `sous resumed this run ${BOUND} times after its worker stopped, and stops trying. Run sous resume ${id} to try again.`);
  return due;
}

/** Adds a note of sous to the run's events, in its root frame. */
const note = (home: HomePaths, id: string, text: string): void => void appendEvents(runPaths(home, id), [{ kind: "note", frame: "", text }]);

/** Adds a note, and passes over a run whose folder went away meanwhile. */
function noteSafely(home: HomePaths, id: string, text: string): void {
  try {
    note(home, id, text);
  } catch {
    // The run's folder is gone, so there are no events to note it in.
  }
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The data of recovery.json, or undefined when it is missing. A file that does not parse, or of the wrong shape, throws a Problem. */
function readData(home: HomePaths): (Data & Record<string, unknown>) | undefined {
  const file = dataFile(home);
  let data: unknown;
  try {
    data = readJson(file);
  } catch (error) {
    const message = (error as Error).message.replace(`${file} is not JSON: `, "");
    throw new Problem(`${file} cannot be read: ${message.replace(/\.$/, "")}.`);
  }
  if (data === undefined) return undefined;
  const entry = (value: unknown) => isMap(value) && typeof value.count === "number" && typeof value.last === "string";
  if (!isMap(data) || !Array.isArray(data.seen) || !data.seen.every((id) => typeof id === "string") || !isMap(data.resumes) || !Object.values(data.resumes).every(entry)) {
    throw new Problem(`${file} cannot be read: it must be an object with a seen list of run ids and a resumes map of count and last.`);
  }
  return data as Data & Record<string, unknown>;
}
