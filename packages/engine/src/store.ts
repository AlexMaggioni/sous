// A run's folder (design 7.1): its paths, its record and its state. Each JSON file is written whole
// to a file of its own and then renamed, so a reader never sees half of it. Every change goes
// through the run's lock. A folder in runs/ whose run.json lacks the format steps-1 is a run of an
// older sous, which this one neither lists nor reads. A run id outside letters, digits and dashes
// names no run, so no id reaches outside runs/.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Missing } from "./errors.js";
import type { HomePaths } from "./home.js";
import { locked } from "./lock.js";
import type { RunRecord } from "./record.js";
import { emptyState, type RunState } from "./state.js";

/** The files of one run. */
export interface RunPaths {
  id: string;
  dir: string;
  /** run.json, the record. */
  record: string;
  /** state.json, where each frame is. */
  state: string;
  /** events.jsonl, what happened. */
  events: string;
  /** What the worker printed. */
  workerLog: string;
  /** Held while a process changes the run's files. */
  lock: string;
  /** hold.json: the entry whose session the person holds, and the process that holds it. */
  hold: string;
  /** The folder of the copies of the run's scripts, at their paths from the project folder. */
  scripts: string;
  /** The folder of the files attached to the run's start. */
  attached: string;
}

/** True for a run id of letters, digits and dashes only, which cannot reach outside runs/ (decision 78). */
const isRunId = (id: string): boolean => /^[A-Za-z0-9-]+$/.test(id);

/** The paths of run `id` in the home. An id with another character is a Problem, since it names no run (decision 78). */
export function runPaths(home: HomePaths, id: string): RunPaths {
  if (!isRunId(id)) throw new Missing(`There is no run ${id}.`);
  const dir = join(home.runs, id);
  return {
    id,
    dir,
    record: join(dir, "run.json"),
    state: join(dir, "state.json"),
    events: join(dir, "events.jsonl"),
    workerLog: join(dir, "worker.log"),
    lock: join(dir, "lock"),
    hold: join(dir, "hold.json"),
    scripts: join(dir, "scripts"),
    attached: join(dir, "attached"),
  };
}

/** Writes `value` as JSON to `file`, through `<file>.<pid>.tmp` and a rename. */
export function writeJson(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

/** The JSON in `file`, or undefined when there is no such file. */
export function readJson<T>(file: string): T | undefined {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new Error(`${file} is not JSON: ${(error as Error).message}`);
  }
}

/** Runs `change` while this process holds the run's lock. */
export const withRun = <T>(run: RunPaths, change: () => T): T => locked(run.lock, `run ${run.id}`, change);

/** The run's record, or undefined when the folder holds no run of this sous. */
export function readRecord(run: RunPaths): RunRecord | undefined {
  const record = readJson<RunRecord>(run.record);
  return record?.format === "steps-1" ? record : undefined;
}

/** Changes the run's record under its lock, and gives it as it is after. */
export function updateRecord(run: RunPaths, change: (record: RunRecord) => void): RunRecord {
  return withRun(run, () => {
    const record = readRecord(run);
    if (!record) throw new Error(`Run ${run.id} is gone.`);
    change(record);
    writeJson(run.record, record);
    return record;
  });
}

/** The run's state, or the state of a run that has entered no step. */
export const readState = (run: RunPaths): RunState => readJson<RunState>(run.state) ?? emptyState();

/** Writes the run's state, under the run's lock, through events.ts: the worker, and a hold given while no worker runs. */
export const writeState = (run: RunPaths, state: RunState): void => writeJson(run.state, state);

/** Who holds an entry's session in a terminal (sous join), from hold.json. */
export interface Hold {
  /** The entry path. */
  entry: string;
  /** The process that holds the session. */
  pid: number;
  /** True once no program of the worker has the session open, so the person may open it. */
  given?: true;
}

/** The run's hold, or undefined when nobody holds a session. */
export const readHold = (run: RunPaths): Hold | undefined => readJson<Hold>(run.hold);

/** Writes the run's hold, or deletes it. Called under the run's lock. */
export function writeHold(run: RunPaths, hold: Hold | undefined): void {
  if (hold) writeJson(run.hold, hold);
  else rmSync(run.hold, { force: true });
}

/** Makes the run's folder with its record, an empty state and no events. A folder that exists throws. */
export function createRun(run: RunPaths, record: RunRecord): void {
  mkdirSync(run.dir);
  writeJson(run.state, emptyState());
  writeFileSync(run.events, "");
  writeJson(run.record, record);
}

/** The records of the home's runs of this sous, the newest first. */
export function listRuns(home: HomePaths): RunRecord[] {
  if (!existsSync(home.runs)) return [];
  const records: RunRecord[] = [];
  for (const id of readdirSync(home.runs)) {
    try {
      const record = readRecord(runPaths(home, id));
      if (record) records.push(record);
    } catch {
      // A run.json that is not JSON is no run of this sous, and neither is a folder whose name is no run id.
    }
  }
  return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}
