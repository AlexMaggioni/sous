// The background service: `sous daemon start`. Every 20 seconds it
//  - starts scheduled runs, and skips one when the schedule's last run has not finished. A
//    schedule comes from `sous schedule add`, or from `schedule` in a workflow file's meta, in the
//    home folder or in a project where sous ran. A workflow edited since the person approved it
//    does not start: the service logs it each time the schedule comes due, and tells the person
//    once for each edit. At its start, as at the first command, sous takes the workflows it finds
//    as approved, once per home;
//  - resumes runs paused at the subscription limit once the limit resets, unless a workflow they
//    use was edited since they started. Then it tells the user once and waits for `sous resume`;
//  - tells the user, once, about a run cut off by a crash or a restart. It waits for `sous resume`.
//    A run a trigger started goes on by itself, at most twice, unless its workflow changed or the
//    config sets triggers.resumeInterrupted to false. Nobody watches such a run;
//  - removes finished runs older than keepDays, when config.json sets it;
//  - once an hour, removes the worktrees whose branch was merged and that have nothing uncommitted.

import { existsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJsonFile, writeJsonFile, writeJsonFileDurably } from "../json-file.js";
import type { RunRecord } from "./records.js";
import { round, type RoundDeps } from "./triggers/round.js";
import { laterRunOnItem, stopNotSaved } from "./triggers/start.js";
import { stopColdRun } from "./worker.js";
import { removeRunQuestions } from "./inbox.js";
import { bootId, processAlive } from "../process-alive.js";
import { openWorkflowDir } from "../workflows/dir.js";
import { recordAction, SERVICE } from "./actions.js";
import { cronMatches, parseCron } from "./cron.js";
import { ensureHome, knownProjects, loadConfig, type HomePaths, type Place } from "./home.js";
import { approveCall, NotApproved } from "./approval-check.js";
import { seedApprovals } from "./approvals.js";
import { createRun, type Launcher } from "./launch.js";
import { notify } from "./notify.js";
import { word } from "./refusal.js";
import { readState } from "./store.js";
import { changedWorkflows, gcRuns, listRuns, pruneRuns, startedAndUnfinished, workerRuns } from "./run.js";

export interface Schedule {
  name: string;
  workflow: string;
  projectDir: string;
  cron: string;
  inputs: Record<string, unknown>;
  place?: Place;
  enabled: boolean;
  createdAt: string;
  /** Set on a schedule read from a workflow file's meta. Its name is the file's path. */
  fromFile?: boolean;
}

interface DaemonState {
  /** The minute each schedule last fired, as YYYY-MM-DDTHH:MM. */
  fired: Record<string, string>;
  /** Automatic resumes tried per run: count after a usage limit, crashes after a crash cut a
   *  trigger's run off. Each has its own most, so one kind never uses up the other's tries. */
  resumes: Record<string, { count: number; lastAt: string; crashes?: number }>;
  /** Runs cut off by a crash or a restart that the user was told about. */
  told?: Record<string, string>;
  /** The schedules the person was told need their yes, with the hashes of the texts it was for. */
  approvalsTold?: Record<string, string>;
  lastPrune?: string;
  lastGc?: string;
}

export function loadSchedules(paths: HomePaths): Schedule[] {
  return readJsonFile<Schedule[]>(paths.schedules) ?? [];
}

export function saveSchedules(paths: HomePaths, schedules: Schedule[]): void {
  writeJsonFile(paths.schedules, schedules);
}

/**
 * The schedules set in workflow files: those of the home folder, which run in a scratch folder,
 * and those of each project where sous ran. A file with a problem in its meta has none; `sous check`
 * shows the problem.
 */
export function fileSchedules(paths: HomePaths): Schedule[] {
  const out: Schedule[] = [];
  const read = (dir: string, projectDir: string, place?: Place) => {
    for (const entry of openWorkflowDir(dir).list()) {
      const extras = entry.extras;
      if (!extras?.schedule || extras.metaProblems?.length) continue;
      out.push({
        name: entry.file,
        workflow: entry.file,
        projectDir,
        cron: extras.schedule.cron,
        inputs: extras.schedule.inputs,
        ...(place ? { place } : {}),
        enabled: true,
        createdAt: "",
        fromFile: true,
      });
    }
  };
  if (existsSync(paths.workflows)) read(paths.workflows, paths.home, "none");
  for (const projectDir of knownProjects(paths)) {
    const dir = join(projectDir, ".sous", "workflows");
    if (existsSync(dir)) read(dir, projectDir);
  }
  return out;
}

function minuteKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const RETRY_LIMIT_MS = 15 * 60 * 1000;

export interface TickDeps {
  now?: Date;
  log?: (line: string) => void;
  notify?: (title: string, body: string) => void;
}

export function tick(paths: HomePaths, launch: Launcher, deps: TickDeps = {}): void {
  const now = deps.now ?? new Date();
  const log = deps.log ?? ((line: string) => process.stdout.write(`${new Date().toISOString()} ${line}\n`));
  const state = readJsonFile<DaemonState>(paths.daemonState) ?? { fired: {}, resumes: {} };
  const config = loadConfig(paths);
  const tell = deps.notify ?? ((title: string, body: string) => notify(title, body, config.notify));
  state.told ??= {};
  const runs = listRuns(paths);

  // Schedules.
  const key = minuteKey(now);
  let schedules = loadSchedules(paths);
  try {
    schedules = [...schedules, ...fileSchedules(paths)];
  } catch (error) {
    log(`could not read the schedules in workflow files: ${(error as Error).message}`);
  }
  for (const schedule of schedules) {
    if (!schedule.enabled || state.fired[schedule.name] === key) continue;
    let cron;
    try {
      cron = parseCron(schedule.cron);
    } catch (error) {
      log(`schedule ${schedule.name}: ${(error as Error).message}`);
      continue;
    }
    if (!cronMatches(cron, now)) continue;
    // The minute goes on the disk before the run starts. A service that dies after the start and
    // comes back within the minute finds it, and does not start the schedule twice.
    state.fired[schedule.name] = key;
    writeJsonFileDurably(paths.daemonState, state);
    const last = runs.find((run) => run.record.schedule === schedule.name);
    // The log names the status sous list shows: a run its worker left running reads paused.
    if (last && startedAndUnfinished(last)) {
      log(`schedule ${schedule.name}: skipped, run ${last.runId} has not finished (${last.saved?.status ?? "running"})`);
      continue;
    }
    try {
      const record = createRun(paths, {
        workflow: schedule.workflow,
        projectDir: schedule.projectDir,
        inputs: schedule.inputs,
        ...(schedule.place ? { place: schedule.place } : {}),
        priority: "schedule",
        origin: "schedule",
        schedule: schedule.name,
        // The person added the schedule, so sous starts it, whatever markers the service has.
        who: { by: "sous", through: { kind: "schedule", schedule: schedule.name } },
      });
      launch(paths, record.runId, "start");
      log(`schedule ${schedule.name}: started run ${record.runId}`);
      if (state.approvalsTold) delete state.approvalsTold[schedule.name];
    } catch (error) {
      log(`schedule ${schedule.name}: could not start: ${(error as Error).message}`);
      // The person approves the edited text once, or runs it once by hand, and the next time goes.
      // They hear of each edit once, however often the schedule comes due.
      const hashes = error instanceof NotApproved ? error.texts.map((text) => text.hash).join(",") : undefined;
      if (error instanceof NotApproved && state.approvalsTold?.[schedule.name] !== hashes) {
        (state.approvalsTold ??= {})[schedule.name] = hashes!;
        const project = schedule.projectDir === paths.home ? "" : ` --project ${word(schedule.projectDir)}`;
        const approve = error.texts.map((text) => `${approveCall(text.workflow, true)}${project}`).join(", then ");
        const names = error.texts.map((text) => text.workflow).join(", ");
        tell(`${error.workflow} needs your approval`, `The schedule ${schedule.name} did not start ${schedule.workflow}, because ${names} is new or changed since you approved it. ${approve} lets it start.`);
      }
    }
  }

  // Automatic resumes.
  for (const run of runs) {
    if (workerRuns(run)) continue;
    // The rule reads a run left running by a worker that died as interrupted.
    const { record, pause } = run;
    if (!pause) {
      delete state.resumes[record.runId];
      delete state.told[record.runId];
      continue;
    }
    // A run older code saved never goes on, so the service neither tells of it nor resumes it.
    // Nor does a dry run, which `sous check --dry-run` runs again.
    if (!run.resume.ok && (run.resume.why === "older" || run.resume.why === "dry-run")) continue;
    // The person stopped this go, and its worker ended before it saved the stop. The service saves
    // it now, so the run stays stopped and never resumes on its own.
    if (stopNotSaved(paths, record)) {
      stopColdRun(paths, record);
      removeRunQuestions(paths, record.runId);
      log(`saved the stop of run ${record.runId}, whose worker ended before it saved it`);
      continue;
    }
    // A run whose item the person started again since never goes on, and sous resume refuses it too.
    if (laterRunOnItem(paths, record)) continue;
    if (pause.reason === "interrupted") {
      if (resumeTriggerRun(paths, run, state, config.triggers?.resumeInterrupted !== false, launch, log, now)) continue;
      // Any other run cut off by a crash or a restart never starts again on its own.
      if (!state.told[record.runId]) {
        state.told[record.runId] = now.toISOString();
        log(`run ${record.runId} was cut off. sous resume ${record.runId} goes on from there.`);
        tell(`${record.workflow} was cut off`, `sous resume ${record.runId} goes on from where it stopped`);
      }
      continue;
    }
    const tried = state.resumes[record.runId];
    if (tried && now.getTime() - Date.parse(tried.lastAt) < RETRY_LIMIT_MS) continue;
    // Only a run paused at the usage limit has a time to resume by itself.
    const due = pause.resumeAt !== undefined && now.getTime() >= pause.resumeAt.getTime();
    if (!due) continue;
    // An edit reaches a run only when the user says so, as with `sous resume`.
    const persisted = readState(paths, record.runId);
    if (!persisted) continue;
    const changed = record.resumeLatest ? [] : changedWorkflows(paths, record, persisted);
    if (changed.length) {
      if (!state.told[record.runId]) {
        state.told[record.runId] = now.toISOString();
        const text = `${changed.join(", ")} changed since ${record.runId} started. sous resume ${record.runId} --latest takes the new version, sous resume ${record.runId} --same goes on with the old one.`;
        log(text);
        tell(`${record.workflow} did not resume`, text);
      }
      continue;
    }
    state.resumes[record.runId] = { ...tried, count: (tried?.count ?? 0) + 1, lastAt: now.toISOString() };
    launch(paths, record.runId, "resume");
    recordAction(paths, { act: "resume", ...SERVICE, runId: record.runId, workflow: record.workflow });
    log(`resumed run ${record.runId} (${persisted.pauseReason})`);
  }

  // Pruning.
  if (config.keepDays !== undefined && (!state.lastPrune || now.getTime() - Date.parse(state.lastPrune) > 3600_000)) {
    state.lastPrune = now.toISOString();
    const removed = pruneRuns(paths, config.keepDays, SERVICE, now);
    if (removed.length) log(`pruned ${removed.length} finished runs older than ${config.keepDays} days`);
  }

  // Merged worktrees.
  if (!state.lastGc || now.getTime() - Date.parse(state.lastGc) > 3600_000) {
    state.lastGc = now.toISOString();
    try {
      const { removed } = gcRuns(paths, SERVICE, { runs });
      for (const entry of removed) log(`removed worktree ${entry.dir} (${entry.reason})`);
    } catch (error) {
      log(`worktree cleanup failed: ${(error as Error).message}`);
    }
  }

  writeJsonFileDurably(paths.daemonState, state);
}

/** The most times the service resumes a trigger's run that a crash cut off. */
const TRIGGER_RESUMES = 2;

/**
 * Resume a run a trigger started that a crash cut off, when the config lets it, it was tried
 * fewer than twice and no workflow it uses changed. True when it resumed.
 */
function resumeTriggerRun(paths: HomePaths, run: { record: RunRecord; resume: { ok: boolean } }, state: DaemonState, allowed: boolean, launch: Launcher, log: (line: string) => void, now: Date): boolean {
  const { record } = run;
  if (!allowed || record.through?.kind !== "trigger" || !run.resume.ok) return false;
  const before = state.resumes[record.runId];
  const tried = before?.crashes ?? 0;
  if (tried >= TRIGGER_RESUMES) return false;
  const persisted = readState(paths, record.runId);
  if (!persisted || changedWorkflows(paths, record, persisted).length) return false;
  state.resumes[record.runId] = { count: before?.count ?? 0, lastAt: now.toISOString(), crashes: tried + 1 };
  writeJsonFileDurably(paths.daemonState, state);
  launch(paths, record.runId, "resume");
  recordAction(paths, { act: "resume", ...SERVICE, runId: record.runId, workflow: record.workflow });
  log(`resumed run ${record.runId} of trigger ${record.through.trigger}, cut off by a crash (try ${tried + 1} of ${TRIGGER_RESUMES})`);
  return true;
}

/** The service's pid while it runs. A pid file from before a reboot names no service. */
export function daemonPid(paths: HomePaths): number | undefined {
  const file = readJsonFile<{ pid?: number; boot?: string }>(paths.daemonPid);
  const pid = Number(file?.pid);
  return processAlive(pid, file?.boot) ? pid : undefined;
}

/**
 * Take the pid file with an exclusive create, so two services that start at the same instant
 * cannot both run. A file whose process is gone, or from an earlier boot, is taken over.
 */
function takeDaemonPid(paths: HomePaths): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(paths.daemonPid, JSON.stringify({ pid: process.pid, boot: bootId(), since: new Date().toISOString() }), { flag: "wx" });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const existing = daemonPid(paths);
    if (existing === process.pid) return;
    if (existing) throw new Error(`the service already runs (pid ${existing})`);
    // A file being written reads empty for an instant, and its writer is alive. One that stays
    // empty is what a power cut left.
    if (readJsonFile(paths.daemonPid) === undefined && Date.now() - changedAt(paths.daemonPid) < 10_000) throw new Error("the service already runs");
    try {
      unlinkSync(paths.daemonPid);
    } catch {
      // Another service took it over first. The next create tells.
    }
  }
  throw new Error("the service already runs");
}

/** When the file last changed, in ms since the epoch, or 0 when it is gone. */
function changedAt(file: string): number {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

export interface DaemonOptions {
  everyMs?: number;
  /** The folder of the sources sous ships. */
  shipped?: string;
  /** The rounds' settings, for tests. */
  round?: Partial<RoundDeps>;
}

/** The service loop, run by `sous daemon run`. */
export async function daemonMain(paths: HomePaths, launch: Launcher, options: DaemonOptions = {}): Promise<void> {
  const everyMs = options.everyMs ?? 20_000;
  ensureHome(paths);
  // The service may run before any command, so it takes the workflows it finds as approved first.
  try {
    seedApprovals(paths);
  } catch (error) {
    process.stdout.write(`${new Date().toISOString()} ${(error as Error).message}\n`);
  }
  takeDaemonPid(paths);
  let running = true;
  // A round runs beside the ticks, one at a time, so a slow source never delays a schedule.
  let rounding: Promise<void> | undefined;
  const startRound = () => {
    if (rounding) return;
    rounding = round(paths, { launch, ...(options.shipped ? { shipped: options.shipped } : {}), ...options.round })
      .then((report) => {
        if (report.claimed.length || report.started.length) process.stdout.write(`${new Date().toISOString()} triggers: ${report.claimed.length} claimed, ${report.started.length} started\n`);
      })
      .catch((error: Error) => {
        process.stdout.write(`${new Date().toISOString()} trigger round failed: ${error.stack ?? String(error)}\n`);
      })
      .finally(() => {
        rounding = undefined;
      });
  };
  const stop = () => {
    running = false;
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.stdout.write(`${new Date().toISOString()} service started\n`);
  while (running) {
    try {
      tick(paths, launch);
    } catch (error) {
      process.stdout.write(`${new Date().toISOString()} tick failed: ${(error as Error).stack ?? String(error)}\n`);
    }
    startRound();
    for (let waited = 0; running && waited < everyMs; waited += 500) await new Promise((r) => setTimeout(r, 500));
  }
  // The round gives the trigger lock back before the service goes.
  await rounding;
  try {
    if (readJsonFile<{ pid?: number }>(paths.daemonPid)?.pid === process.pid) unlinkSync(paths.daemonPid);
  } catch {
    // already gone
  }
  process.stdout.write(`${new Date().toISOString()} service stopped\n`);
}
