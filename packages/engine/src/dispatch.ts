// The door to the dispatcher (triggers design 8.6 and 9): every start of a run's worker goes
// through here. Each home has one dispatcher in this process, made on first use. Its queue is
// ~/.sous/queue.json, read and written under a lock of the home. Every run is in the group of its
// project, `project:<real path>`, whose cap is `concurrency` in the project's .sous/config.json,
// else in ~/.sous/config.json, else 3, read at each request and look. A run asked for with a
// group is in that group too, with the cap its latest request gave. A run works while its record
// says running and its worker lives, counted from the run store at each call.
//
// A start or a run that goes on claims a slot. With one, it begins at once. Without one, the run
// becomes `queued`, with a `queued` status event, and waits in the queue. A look begins the queued
// runs that have a slot: after each request, when a worker this process started exits, and every
// two seconds. A begin makes the place of a run that never began, writes a `running` status event
// and starts the worker. A begin that fails makes the run failed, and the look goes on.
//
// The worker runs detached, one per run, as the leader of a process group that holds the programs
// it starts. It writes its output to the run's worker.log.

import { createDispatcher, type Dispatcher, type Entry, type Group, type Queue } from "@sous-run/dispatcher";
import type { Started } from "@sous-run/sdk";
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Missing, Problem } from "./errors.js";
import { appendEvents } from "./events.js";
import { personEnv, type HomePaths } from "./home.js";
import { alive, locked, newRunId } from "./lock.js";
import type { Plan } from "./plan.js";
import { projectCap } from "./project.js";
import type { RunRecord } from "./record.js";
import { dropStart, fetchStart, type Fetched } from "./remote.js";
import { beginPlace, checkBegin, checkStart, discardRun, makeRun, writeQueued, type Launch } from "./runs.js";
import { listRuns, readJson, readRecord, runPaths, updateRecord, withRun, writeJson } from "./store.js";

/** The file the worker process runs, next to this one: worker-entry.ts under tsx, worker-entry.js once built. */
const WORKER = fileURLToPath(new URL(`./worker-entry${extname(fileURLToPath(import.meta.url))}`, import.meta.url));

/** How often a look runs with nothing else to start it. */
const LOOK_MS = 2000;

/** How old a folder of attached files staged for a start must be before the dispatcher removes it. */
const STALE_MS = 3_600_000;

/** The group of a project's runs, by the project folder's real path. */
function projectGroup(projectDir: string): string {
  try {
    return `project:${realpathSync(projectDir)}`;
  } catch {
    return `project:${projectDir}`;
  }
}

/** The groups of a run: its project's, with the project's cap now, and the group its start asked for. */
const groupsOf = (home: HomePaths, record: Pick<RunRecord, "projectDir" | "group">): Group[] => [
  { name: projectGroup(record.projectDir), cap: projectCap(home, record.projectDir) },
  ...(record.group ? [record.group] : []),
];

/**
 * The number of the home's runs in each group that work: the record says running and the worker
 * lives. It reads every record once.
 */
function workingCounts(home: HomePaths): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of listRuns(home)) {
    if (record.status !== "running" || record.pid === undefined || !alive(record.pid)) continue;
    for (const group of [projectGroup(record.projectDir), ...(record.group ? [record.group.name] : [])]) counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return counts;
}

/** The home's queued runs in queue order: those an answer or recovery put at the front first, then the oldest first. */
function queuedRuns(home: HomePaths): RunRecord[] {
  return listRuns(home)
    .filter((record) => record.status === "queued")
    .sort((a, b) => Number(b.front === true) - Number(a.front === true) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** A queued run's entry as the run store gives it, at the time the run was made. */
function storedEntry(home: HomePaths, record: RunRecord): Entry {
  return { id: record.id, groups: groupsOf(home, record), at: record.createdAt };
}

/**
 * Reads queue.json under its lock. A file that is not JSON is kept beside it as queue.json.bad, and
 * the queue is made again from the run store.
 */
function readQueue(home: HomePaths, file: string): Entry[] {
  try {
    return readJson<Entry[]>(file) ?? [];
  } catch {
    renameSync(file, `${file}.bad`);
    const entries = queuedRuns(home).map((record) => storedEntry(home, record));
    writeJson(file, entries);
    return entries;
  }
}

/**
 * The home's queue in queue.json, an array of entries in order. Each read and write holds the lock
 * of the queue, and a write goes through a temp file and a rename. A home that is gone has an empty
 * queue that takes nothing.
 */
function fileQueue(home: HomePaths): Queue & { held<T>(change: () => T): T } {
  const file = join(home.home, "queue.json");
  const lock = join(home.home, "queue.lock");
  const change = <T>(edit: (entries: Entry[]) => T, none: T): T => {
    if (!existsSync(home.home)) return none;
    return locked(lock, "the queue", () => {
      const entries = readQueue(home, file);
      const out = edit(entries);
      writeJson(file, entries);
      return out;
    });
  };
  return {
    held: (change) => locked(lock, "the queue", change),
    list: () => (existsSync(home.home) ? locked(lock, "the queue", () => readQueue(home, file)) : []),
    add: (entry, front) => change((entries) => void (front ? entries.unshift(entry) : entries.push(entry)), undefined),
    remove: (id) =>
      change((entries) => {
        const kept = entries.filter((entry) => entry.id !== id);
        const removed = kept.length < entries.length;
        entries.splice(0, entries.length, ...kept);
        return removed;
      }, false),
  };
}

/**
 * Makes queue.json agree with the run store when the home's dispatcher is made: it drops the
 * entries whose run is gone or no longer queued, keeps the others as they were written, and adds
 * each queued run the file lacks. A run marked `front` goes before the others, and the rest go at
 * the back, the oldest first.
 */
function reconcile(home: HomePaths, queue: ReturnType<typeof fileQueue>): void {
  if (existsSync(home.home)) queue.held(() => reconcileHeld(home, queue));
}

/** The part of reconcile under the queue's lock. */
function reconcileHeld(home: HomePaths, queue: Queue): void {
  const queued = queuedRuns(home);
  const ids = new Set(queued.map((record) => record.id));
  const listed = queue.list();
  for (const entry of listed) if (!ids.has(entry.id)) queue.remove(entry.id);
  const kept = new Set(listed.map((entry) => entry.id));
  const missing = queued.filter((record) => !kept.has(record.id));
  for (const record of missing.filter((record) => record.front).reverse()) queue.add(storedEntry(home, record), true);
  for (const record of missing.filter((record) => !record.front)) queue.add(storedEntry(home, record), false);
}

/** Removes the folders of attached files that a start staged over an hour ago and never moved into its run, as a process that died leaves them. */
function removeStale(home: HomePaths): void {
  const before = Date.now() - STALE_MS;
  for (const name of existsSync(home.home) ? readdirSync(home.home) : []) {
    if (!name.startsWith("attaching-")) continue;
    const folder = join(home.home, name);
    try {
      if (statSync(folder).mtimeMs < before) rmSync(folder, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to remove.
    }
  }
}

/** The home's dispatcher in this process, the timer of its looks, and the working counts of the call under way. */
interface Door {
  dispatcher: Dispatcher;
  timer: NodeJS.Timeout;
  /** The counts read for the claim or look under way. Each claim and look reads them again, and they last to the end of the current turn of the event loop. */
  counts?: Map<string, number>;
}

/** The dispatcher of each home this process used, by the home's folder. */
const doors = new Map<string, Door>();

/** The home's dispatcher, made on first use. */
function dispatcherOf(home: HomePaths): Dispatcher {
  const known = doors.get(home.home);
  if (known) return known.dispatcher;
  const queue = fileQueue(home);
  removeStale(home);
  reconcile(home, queue);
  const door: Door = {
    dispatcher: createDispatcher({
      queue,
      working: (group) => working(door, home, group),
      begin: (id) => begin(home, id),
      onFailure: (id, error) => failBegin(home, id, error),
    }),
    timer: setInterval(() => void look(home), LOOK_MS),
  };
  door.timer.unref();
  doors.set(home.home, door);
  return door.dispatcher;
}

/**
 * The number of the home's runs in `group` that work, from counts read once per claim or look. A
 * look the dispatcher starts by itself, after a begin settles, runs in a later turn and reads them
 * again.
 */
function working(door: Door, home: HomePaths, group: string): number {
  if (door.counts === undefined) {
    door.counts = workingCounts(home);
    queueMicrotask(() => (door.counts = undefined));
  }
  return door.counts.get(group) ?? 0;
}

/** The home's dispatcher, with the working counts to be read again by its next claim or look. */
function fresh(home: HomePaths): Dispatcher {
  const dispatcher = dispatcherOf(home);
  const door = doors.get(home.home);
  if (door) door.counts = undefined;
  return dispatcher;
}

/**
 * Makes the home's dispatcher when the server starts (triggers design 9.5), so the queue is read
 * again, then looked at now and every two seconds with no request needed. A run queued under an
 * older server begins once its slot frees, even when no process of this server started the worker
 * that held the slot.
 */
export function startDispatch(home: HomePaths): void {
  dispatcherOf(home);
  void look(home);
}

/**
 * Stops the home's dispatcher in this process: its timer stops, a worker that ends no longer looks,
 * and the next start, answer or server makes a new one. The server calls it when it stops.
 */
export function stopDispatch(home: HomePaths): void {
  const door = doors.get(home.home);
  if (!door) return;
  clearInterval(door.timer);
  doors.delete(home.home);
}

/**
 * Runs a look: the project caps of the queued runs are read again, then each queued run with a
 * slot begins. A home that is gone has nothing to look at, and a look that fails waits for the next.
 */
function look(home: HomePaths): Promise<void> {
  if (!existsSync(home.home)) return Promise.resolve();
  const dispatcher = fresh(home);
  try {
    // A claim notes the caps of its groups as the latest, whether it is given or refused, and a
    // claim released at once holds nothing: the dispatcher's claim contract.
    const projects = new Map<string, Group>();
    for (const entry of dispatcher.queued()) {
      const project = entry.groups.find((group) => group.name.startsWith("project:"));
      const record = readRecord(runPaths(home, entry.id));
      if (project && record && !projects.has(project.name)) projects.set(project.name, { name: project.name, cap: projectCap(home, record.projectDir) });
    }
    for (const group of projects.values()) dispatcher.claim([group])?.release();
  } catch {
    // A record or a config that cannot be read now keeps the caps the dispatcher had.
  }
  return dispatcher.look().catch(() => {});
}

/**
 * Starts the run's worker, detached, with the run set to running, and gives the run's record. A
 * worker that runs already is left as it is. With `event`, a `running` status event says the run
 * runs again (decision 108). When the worker exits, the home's dispatcher looks.
 */
function startWorker(home: HomePaths, id: string, event = false): RunRecord {
  const run = runPaths(home, id);
  return withRun(run, () => {
    const before = readRecord(run);
    if (!before) throw new Missing(`There is no run ${id}.`);
    if (before.pid !== undefined && alive(before.pid) && before.status === "running") return before;
    if (event) appendEvents(run, [{ kind: "status", frame: "", status: "running" }]);
    updateRecord(run, (record) => {
      record.status = "running";
      delete record.pid;
      delete record.endedAt;
      delete record.reason;
      delete record.limit;
      delete record.front;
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
      child.on("exit", () => void lookIfOpen(home));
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

/** Runs a look when the home's dispatcher in this process is open, as when a worker ends. */
function lookIfOpen(home: HomePaths): void {
  if (doors.has(home.home)) void look(home);
}

/**
 * Begins a queued run on the slot a look holds for it. A run that never began is checked first: a
 * gone project folder fails it. A run `from` a remote fetches next, outside the run's lock. Under
 * the lock, the record is read again: a run no longer queued, such as one that began or stopped
 * meanwhile, is left as it is. A run that never began gets its place, then a
 * `running` status event and its worker.
 */
async function begin(home: HomePaths, id: string): Promise<void> {
  const run = runPaths(home, id);
  const record = existsSync(run.dir) ? readRecord(run) : undefined;
  if (record?.status !== "queued") return;
  if (record.start) checkBegin(record);
  const from = record.start?.from;
  if (from === undefined) return beginNow(home, id);
  try {
    const fetched = await fetchStart(record.projectDir, from.remote, from.branch, id);
    beginNow(home, id, fetched);
  } finally {
    await dropStart(record.projectDir, id);
  }
}

/** The part of a begin under the run's lock. */
function beginNow(home: HomePaths, id: string, fetched?: Fetched): void {
  const run = runPaths(home, id);
  if (!existsSync(run.dir)) return;
  withRun(run, () => {
    if (readRecord(run)?.status !== "queued") return;
    beginPlace(home, id, fetched);
    startWorker(home, id, true);
  });
}

/**
 * Makes a run whose begin threw failed, with a `failed` status event that gives the reason. A run
 * that stopped, ended or works meanwhile, or whose folder is gone, is left as it is.
 */
function failBegin(home: HomePaths, id: string, error: unknown): void {
  const run = runPaths(home, id);
  if (!existsSync(run.dir)) return;
  const reason = error instanceof Error ? error.message : String(error);
  withRun(run, () => {
    const now = readRecord(run);
    if (!now || now.status === "done" || now.status === "stopped" || now.status === "failed") return;
    if (now.status === "running" && now.pid !== undefined && alive(now.pid)) return;
    appendEvents(run, [{ kind: "status", frame: "", status: "failed", reason }]);
    updateRecord(run, (record) => {
      record.status = "failed";
      record.reason = reason;
      record.endedAt = new Date().toISOString();
    });
  });
}

/** The queue entry of a run, asked for now. */
const entryOf = (home: HomePaths, record: RunRecord): Entry => ({ id: record.id, groups: groupsOf(home, record), at: new Date().toISOString() });

/** Puts a queued run in the queue, at the back or the front, then looks, and gives the record. */
function enqueue(home: HomePaths, record: RunRecord, front: boolean): RunRecord {
  dispatcherOf(home).enqueue(entryOf(home, record), front);
  void look(home);
  return record;
}

/**
 * Starts a run of `plan`, and gives its record. The start's checks come first, and a problem with
 * them starts nothing. With a slot, the run gets its place and its worker now. Without one, it is
 * queued with no place, at the back. A run `from` a remote goes through startFrom.
 */
export function startRun(home: HomePaths, plan: Plan, launch: Launch): RunRecord {
  const checked = checkStart(home, plan, launch);
  const claim = fresh(home).claim(groupsOf(home, { projectDir: checked.projectDir, ...(launch.group ? { group: launch.group } : {}) }));
  if (!claim) return enqueue(home, writeQueued(home, plan, launch, checked), false);
  try {
    return startWorker(home, makeRun(home, plan, launch, checked).id);
  } finally {
    claim.release();
    void look(home);
  }
}

/**
 * Starts a run of `plan` `from` a remote, and gives its record. The checks read the project folder
 * first (choice 36). With a slot, sous fetches the remote's branch into a ref of the run's id,
 * awaiting git, and makes the worktree from the fetched commit, so a failed fetch leaves no run.
 * The ref goes once the run is made or the start failed. Without a slot, the run is queued and its
 * begin fetches.
 */
export async function startFrom(home: HomePaths, plan: Plan, launch: Launch & { from: { remote: string; branch?: string } }): Promise<RunRecord> {
  const checked = checkStart(home, plan, launch);
  const claim = fresh(home).claim(groupsOf(home, { projectDir: checked.projectDir, ...(launch.group ? { group: launch.group } : {}) }));
  if (!claim) return enqueue(home, writeQueued(home, plan, launch, checked), false);
  const id = launch.id ?? newRunId();
  try {
    const fetched = await fetchStart(checked.projectDir, launch.from.remote, launch.from.branch, id);
    return startWorker(home, makeRun(home, plan, { ...launch, id }, checked, fetched).id);
  } finally {
    claim.release();
    await dropStart(checked.projectDir, id);
    void look(home);
  }
}

/**
 * Lets a run that exists go on, once its caller decided so and released the run's lock: a tell or
 * a choice to a waiting run, or a resume. With a slot, the worker starts now, after a `running`
 * status event when `event` asks for one. Without one, or for a run that never began, the run
 * becomes queued, with a `queued` status event, at the front or the back, and its begin starts the
 * worker. Gives the record.
 */
export function goOn(home: HomePaths, id: string, front: boolean, event: boolean): RunRecord {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) throw new Missing(`There is no run ${id}.`);
  const claim = record.start ? undefined : fresh(home).claim(groupsOf(home, record));
  if (claim) {
    try {
      return startWorker(home, id, event);
    } finally {
      claim.release();
      void look(home);
    }
  }
  const queued = withRun(run, () => {
    // A stop or another call that changed the run since its caller decided wins.
    const now = readRecord(run);
    if (!now || now.status !== record.status || now.pid !== record.pid) return now;
    appendEvents(run, [{ kind: "status", frame: "", status: "queued" }]);
    return updateRecord(run, (now) => {
      now.status = "queued";
      delete now.pid;
      delete now.endedAt;
      delete now.reason;
      delete now.limit;
      // The record keeps the front place too, so the queue made again after a crash keeps it.
      if (front) now.front = true;
      else delete now.front;
    });
  });
  if (!queued) throw new Missing(`There is no run ${id}.`);
  return queued.status === "queued" ? enqueue(home, queued, front) : queued;
}

/** Takes a run out of the home's queue. */
export function unqueue(home: HomePaths, id: string): void {
  dispatcherOf(home).remove(id);
}

/** Discards a run that does not run, after it leaves the queue. */
export function discard(home: HomePaths, id: string): ReturnType<typeof discardRun> {
  unqueue(home, id);
  return discardRun(home, id);
}

/** What a start answers: the run's id, and for a queued run, how many entries of its groups wait ahead of it. */
export function startedOf(home: HomePaths, record: RunRecord): Started {
  const entries = record.status === "queued" ? dispatcherOf(home).queued() : [];
  const at = entries.findIndex((entry) => entry.id === record.id);
  if (at < 0) return { id: record.id };
  const mine = new Set(groupsOf(home, record).map((group) => group.name));
  const ahead = entries.slice(0, at).filter((entry) => entry.groups.some((group) => mine.has(group.name))).length;
  return { id: record.id, queued: { ahead } };
}
