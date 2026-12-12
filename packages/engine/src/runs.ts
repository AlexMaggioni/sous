// The run functions that start a run and its worker (design 6.1, 9.1 and 17.2), and the ones that
// end what a dead worker left and discard a run. A run starts from a plan with its launch options:
// sous reads the copies of its scripts, makes the place, writes the run's folder with the record and
// the copies, and starts a worker detached, one per run, as the leader of a process group that holds
// the programs it starts. The worker runs the project's setup in a new worktree before the first
// step. The other run functions start a new worker the same way when a run goes on. A run whose plan
// has a parallel step, at any depth, starts only in a git repository with a commit, since each branch
// gets a worktree (8.2). Discard runs the project's teardown in each worktree before it removes the
// worktree (6.9).

import type { Discarded } from "@sous-run/sdk";
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, rmSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Missing, Problem } from "./errors.js";
import { appendEvents } from "./events.js";
import { ensureHome, personEnv, type HomePaths } from "./home.js";
import { alive, newRunId } from "./lock.js";
import { copyInto, createNotes, hasCommit, isFolder, makePlace, removePlace } from "./place.js";
import type { Plan, SessionSettings } from "./plan.js";
import type { RunRecord } from "./record.js";
import { placeEnv } from "./script-runs.js";
import { endOut, planScripts, readCopies, runScript, scriptLine, writeCopies } from "./scripts.js";
import { createRun, readRecord, runPaths, updateRecord, withRun } from "./store.js";
import { setupFailed } from "./words.js";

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
  /** The files git ignores that sous copies into a new worktree. */
  copy?: string[];
  /** The project's setup script, as a path from the project folder. */
  setup?: string;
  /** The project's teardown script, as a path from the project folder. */
  teardown?: string;
}

/** True when the plan has a parallel step, also inside a nested workflow. */
const hasParallel = (plan: Plan): boolean => plan.steps.some((step) => step.kind === "parallel" || (step.kind === "workflow" && hasParallel(step.plan)));

/**
 * Starts a run of `plan` and its worker, and gives the run's record. A script the project lacks
 * starts nothing: sous reads every copy before it makes the place.
 */
export function startRun(home: HomePaths, plan: Plan, launch: Launch): RunRecord {
  ensureHome(home);
  const projectDir = resolve(launch.project);
  if (!isFolder(projectDir)) throw new Problem(`The project folder ${projectDir} is not a folder.`);
  const envFile = launch.envFile === undefined ? undefined : resolve(launch.envFile);
  if (envFile !== undefined && !existsSync(envFile)) throw new Problem(`The --env-file ${envFile} does not exist.`);
  if (hasParallel(plan) && !hasCommit(projectDir)) throw new Problem("A parallel step gives each branch a worktree, which needs a git repository with a commit.");
  const own = [launch.setup, launch.teardown].filter((path): path is string => path !== undefined);
  const copies = readCopies(projectDir, [...new Set([...own, ...planScripts(plan)])]);
  const id = newRunId();
  const wanted = launch.place ?? (hasCommit(projectDir) ? "worktree" : "folder");
  const place = makePlace(id, projectDir, home.worktrees, wanted);
  const copy = [...new Set(launch.copy ?? [])];
  const missing = place.place === "worktree" ? copyInto(projectDir, place.folder, copy) : [];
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
    ...(copies.commit ? { startCommit: copies.commit } : {}),
    ...(copy.length ? { copy } : {}),
    ...(launch.setup ? { setup: launch.setup } : {}),
    ...(launch.teardown ? { teardown: launch.teardown } : {}),
    worktrees: place.branch ? [{ folder: join(home.worktrees, id), branch: place.branch }] : [],
  };
  const run = runPaths(home, id);
  createRun(run, record);
  writeCopies(run.scripts, copies);
  const notes = [...copies.notes, ...missing.map((path) => `The project has no ${path}, so sous did not copy it into the worktree.`)];
  if (notes.length) appendEvents(run, notes.map((text) => ({ kind: "note" as const, frame: "", text })));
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
    if (!before) throw new Missing(`There is no run ${id}.`);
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

/** How long the end of a dead worker's programs waits for them to end on SIGTERM before it kills them. */
const LEFTOVER_MS = 3000;

/** Sends `signal` to a process, or to a process group for a negative id. One that has ended already is fine. */
export function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // It has ended.
  }
}

/** Waits `ms` milliseconds. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ends the process groups `groups`: SIGTERM, then SIGKILL to those still there after LEFTOVER_MS. */
async function endGroups(groups: number[]): Promise<void> {
  for (const group of groups) signal(-group, "SIGTERM");
  const end = Date.now() + LEFTOVER_MS;
  while (groups.some((group) => alive(-group)) && Date.now() < end) await sleep(100);
  for (const group of groups) signal(-group, "SIGKILL");
}

/**
 * Ends what a worker that died left: its process group, which holds the programs it started, and
 * the process group of each script that ran. `worker` is the worker the caller found dead. When
 * the record names another one by now, a call that ran at the same time started it, and nothing is
 * ended.
 */
export async function endLeftovers(home: HomePaths, id: string, worker: number | undefined): Promise<void> {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (worker === undefined || alive(worker) || record?.pid !== worker) return;
  const scripts = record.scriptPids ?? [];
  await endGroups([worker, ...scripts]);
  // A script's process is gone once its parent, which died with the worker, is no longer there to keep it.
  const end = Date.now() + LEFTOVER_MS;
  while (scripts.some((pid) => alive(pid)) && Date.now() < end) await sleep(50);
  if (!scripts.length) return;
  withRun(run, () => {
    const now = readRecord(run);
    if (now?.pid === worker && now.scriptPids) updateRecord(run, (r) => void delete r.scriptPids);
  });
}

/**
 * Runs the project's teardown from its copy in each worktree of the run that is still there, and
 * gives a note for each one that failed (6.9).
 */
async function tearDown(home: HomePaths, record: RunRecord): Promise<string[]> {
  const run = runPaths(home, record.id);
  if (record.teardown === undefined || !existsSync(join(run.scripts, record.teardown))) return [];
  const script = { script: record.teardown, args: [] };
  const notes: string[] = [];
  for (const one of record.worktrees) {
    if (!isFolder(one.folder)) continue;
    const ran = await runScript(scriptLine(run.scripts, script), { cwd: one.folder, stdin: "", env: placeEnv(record, one.folder, one.branch) });
    appendEvents(run, [{ kind: "script", frame: "", phase: "teardown", command: record.teardown, code: ran.code, ms: ran.ms }]);
    if (ran.code !== 0) notes.push(setupFailed("teardown", record.teardown, ran.code, ran.output));
  }
  return notes;
}

/**
 * Deletes a run that does not run: its folder, its output folders (decision 77), and each worktree
 * and branch sous made for it. Gives the notes sous adds to the reply, such as a failed teardown
 * (decision 104). The CLI words the rest from the run's view before the call.
 */
export async function discardRun(home: HomePaths, id: string): Promise<Discarded> {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) throw new Missing(`There is no run ${id}.`);
  const status = shownStatus(record);
  if (status === "running") throw new Problem(`Run ${id} runs. Stop the run first with sous stop ${id}.`);
  if (status === "interrupted") await endLeftovers(home, id, record.pid);
  const torn = await tearDown(home, record);
  endOut(record.folder, id);
  for (const one of record.worktrees) removePlace(record.projectDir, home.worktrees, basename(one.folder), one.branch);
  rmSync(run.dir, { recursive: true, force: true });
  return { notes: torn };
}
