// Starting and stopping a run's worker. The commands use it, and so does a worker, which starts the
// worker of each helper run a member starts.
//
// The record and the worker agree under the run's lock. A worker starts only from a record that
// says running, and goes away at once when a stop came first. A stop that finds a live worker
// signals it, and writes stopped itself only while the record still names the worker it ended.

import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync } from "node:fs";
import { shownStatus } from "./show.js";
import { alive, locked, readMembers, readRecord, updateMember, updateRecord, type RunPaths, type RunRecord } from "./store.js";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // It has ended.
  }
}

/**
 * Starts the run's worker, detached, with its output in worker.log. The run counts as running from
 * here, with no end time or reason. A worker that cannot start, such as in a folder that is gone,
 * leaves the run failed with the reason, and this throws it.
 */
export function startWorker(run: RunPaths, cwd: string): void {
  locked(run, () => {
    updateRecord(run, (r) => {
      r.status = "running";
      delete r.pid;
      delete r.endedAt;
      delete r.reason;
    });
    const log = openSync(run.workerLog, "a");
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "_worker", run.id], { cwd, detached: true, stdio: ["ignore", log, log] });
    closeSync(log);
    // A spawn that fails says so in an event after this, and gives no pid now.
    child.on("error", () => {});
    if (child.pid === undefined) {
      const reason = `Could not start the run's worker in ${cwd}${existsSync(cwd) ? "" : ", a folder that is gone"}.`;
      updateRecord(run, (r) => Object.assign(r, { status: "failed", endedAt: new Date().toISOString(), reason }));
      throw new Error(reason);
    }
    updateRecord(run, (r) => (r.pid = child.pid));
    child.unref();
  });
}

/**
 * Ends what a worker that died left: its process group, which holds the programs it started, and
 * the process group of each route's command that ran. `worker` is the worker the caller found
 * dead. When the record names another one by now, a command that ran at the same time started it,
 * and nothing is ended.
 */
export async function endLeftovers(run: RunPaths, worker: number | undefined): Promise<void> {
  const commands = locked(run, () => {
    if (readRecord(run)!.pid !== worker) return undefined;
    return Object.entries(readMembers(run)).flatMap(([name, state]) => (state.commandPid === undefined ? [] : [{ name, pid: state.commandPid }]));
  });
  if (!commands) return;
  const groups = [worker, ...commands.map((command) => command.pid)].filter((pid): pid is number => pid !== undefined);
  for (const pid of groups) signal(-pid, "SIGTERM");
  const end = Date.now() + 3000;
  while (groups.some((pid) => alive(-pid)) && Date.now() < end) await sleep(100);
  for (const pid of groups) signal(-pid, "SIGKILL");
  for (const { name, pid } of commands) {
    updateMember(run, name, (s) => {
      if (s.commandPid === pid) delete s.commandPid;
    });
  }
}

/**
 * Writes the run stopped, under the lock, only while its record is as `seen` left it: the same
 * status and the same worker. Gives false when another command changed it meanwhile.
 */
function stopAsSeen(run: RunPaths, seen: RunRecord, reason: string): boolean {
  return locked(run, () => {
    const now = readRecord(run)!;
    if (now.status !== seen.status || now.pid !== seen.pid) return false;
    updateRecord(run, (r) => Object.assign(r, { status: "stopped", endedAt: new Date().toISOString(), reason }));
    return true;
  });
}

/** How long a stop waits for a worker to end on SIGTERM before it kills it. */
const STOP_MS = 10_000;
/** How long a stop waits for a starting worker to have a pid. */
const NO_PID_MS = 5_000;

/**
 * Stops the run and keeps its folder and sessions. A worker that lives gets SIGTERM and writes the
 * stop itself; after 10 seconds it is killed. When a resume starts another worker meanwhile, the
 * stop looks again and signals that one too, so the run never shows stopped with a worker alive.
 */
export async function stopRun(run: RunPaths): Promise<void> {
  const noPidUntil = Date.now() + NO_PID_MS;
  for (;;) {
    const record = readRecord(run)!;
    const status = shownStatus(record);
    if (status === "waiting") {
      if (stopAsSeen(run, record, "Stopped while it waited for the person.")) return;
      continue;
    }
    if (status === "interrupted") {
      await endLeftovers(run, record.pid);
      if (stopAsSeen(run, record, "Stopped after its worker had ended. sous2 stop ended the programs and commands it left.")) return;
      continue;
    }
    if (status !== "running") return;
    if (record.pid === undefined) {
      // A worker is being started. One that never got a pid is no worker at all.
      if (Date.now() > noPidUntil && stopAsSeen(run, record, "Stopped before its worker started.")) return;
      await sleep(100);
      continue;
    }
    const worker = record.pid;
    signal(worker, "SIGTERM");
    const end = Date.now() + STOP_MS;
    const same = () => {
      const now = readRecord(run)!;
      return now.pid === worker && shownStatus(now) === "running";
    };
    while (same() && Date.now() < end) await sleep(100);
    if (!same()) continue;
    signal(worker, "SIGKILL");
    await endLeftovers(run, worker);
    if (stopAsSeen(run, { ...record, pid: worker }, "Stopped by sous2 stop, which killed the worker after 10 seconds.")) return;
  }
}
