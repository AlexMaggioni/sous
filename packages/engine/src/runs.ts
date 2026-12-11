// The run functions that start a run and its worker (design 9.1 and 17.2). A run starts from a
// plan with its launch options: the run's folder gets the record, the place gets made, and a
// worker starts detached, one per run. The other run functions start a new worker the same way
// when a run goes on.

import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Problem } from "./errors.js";
import { ensureHome, personEnv, type HomePaths } from "./home.js";
import { alive, newRunId } from "./lock.js";
import { createNotes, hasCommit, isFolder, makePlace } from "./place.js";
import type { Plan, SessionSettings } from "./plan.js";
import type { RunRecord } from "./record.js";
import { createRun, readRecord, runPaths, updateRecord, withRun } from "./store.js";

/** The file the worker process runs, next to this one: worker-entry.ts under tsx, worker-entry.js once built. */
const WORKER = fileURLToPath(new URL(`./worker-entry${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/** How a run starts, beside its plan. */
export interface Launch {
  /** The project folder. */
  project: string;
  /** Where the run works. A project with a commit gets a worktree by default. */
  place?: "worktree" | "folder";
  inputs?: Record<string, string>;
  handsOff?: boolean;
  /** The overseer's settings, which send each question to the overseer instead of the person. */
  overseer?: SessionSettings;
  envFile?: string;
  title?: string;
  workflow?: { name: string; file: string };
}

/** Starts a run of `plan` and its worker, and gives the run's record. */
export function startRun(home: HomePaths, plan: Plan, launch: Launch): RunRecord {
  ensureHome(home);
  const projectDir = resolve(launch.project);
  if (!isFolder(projectDir)) throw new Problem(`The project folder ${projectDir} is not a folder.`);
  const envFile = launch.envFile === undefined ? undefined : resolve(launch.envFile);
  if (envFile !== undefined && !existsSync(envFile)) throw new Problem(`The --env-file ${envFile} does not exist.`);
  const id = newRunId();
  const wanted = launch.place ?? (hasCommit(projectDir) ? "worktree" : "folder");
  const place = makePlace(id, projectDir, home.worktrees, wanted);
  createNotes(place.folder);
  const record: RunRecord = {
    format: "steps-1",
    id,
    status: "running",
    createdAt: new Date().toISOString(),
    title: launch.title ?? plan.name,
    projectDir,
    folder: place.folder,
    place: place.place,
    ...(place.branch ? { branch: place.branch } : {}),
    ...(launch.workflow ? { workflow: launch.workflow } : {}),
    inputs: launch.inputs ?? {},
    plan,
    ...(launch.handsOff ? { handsOff: true as const } : {}),
    ...(launch.overseer ? { overseer: launch.overseer } : {}),
    ...(envFile ? { envFile } : {}),
    worktrees: place.branch ? [{ folder: join(home.worktrees, id), branch: place.branch }] : [],
  };
  createRun(runPaths(home, id), record);
  return startWorker(home, id);
}

/**
 * Starts the run's worker, detached, with the run set to running. The worker writes its output to
 * the run's worker.log. Gives the run's record.
 */
export function startWorker(home: HomePaths, id: string): RunRecord {
  const run = runPaths(home, id);
  return withRun(run, () => {
    const before = readRecord(run);
    if (!before) throw new Problem(`There is no run ${id}.`);
    if (before.pid !== undefined && alive(before.pid) && before.status === "running") return before;
    updateRecord(run, (record) => {
      record.status = "running";
      delete record.pid;
      delete record.endedAt;
      delete record.reason;
      delete record.limit;
    });
    const log = openSync(run.workerLog, "a");
    let pid: number | undefined;
    try {
      const child = spawn(process.execPath, [...process.execArgv, WORKER, id], {
        cwd: before.projectDir,
        env: { ...personEnv(), SOUS_HOME: home.home },
        detached: true,
        stdio: ["ignore", log, log],
      });
      child.on("error", () => {});
      pid = child.pid;
      child.unref();
    } finally {
      closeSync(log);
    }
    if (pid === undefined) {
      const reason = `Could not start the run's worker in ${before.projectDir}. ${run.workerLog} may say why.`;
      updateRecord(run, (record) => {
        record.status = "failed";
        record.reason = reason;
        record.endedAt = new Date().toISOString();
      });
      throw new Problem(reason);
    }
    const started = pid;
    return updateRecord(run, (record) => {
      record.pid = started;
    });
  });
}

/** The status a list shows: a run whose record says running but whose worker is gone shows interrupted. */
export function shownStatus(record: RunRecord): RunRecord["status"] | "interrupted" {
  if (record.status !== "running") return record.status;
  return record.pid !== undefined && alive(record.pid) ? "running" : "interrupted";
}
