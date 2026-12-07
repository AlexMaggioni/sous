// The schedules of a home: <home>/schedule-state.json, with one entry per project and workflow,
// `sous schedule on` and `off`, which turn one on and off for the project of the current folder,
// `sous schedule`, which lists them, the hold of an entry whose file changed, and the round, which
// fires the schedules whose minute came.
//
// Pure: it reads and writes files only through store.ts, runs.ts and place.ts. The state file
// changes only under the lock <home>/schedules.lock. Nothing stores the hold: it is worked out
// from the files each time. sous 0.1.0 kept its schedules as a list in <home>/schedules.json, and
// this file never reads, writes, moves or deletes it (decision 70).

import { createHash } from "node:crypto";
import { join } from "node:path";
import { latest, next, parseCron } from "./cron.js";
import { Problem, Usage } from "./errors.js";
import { userHome, type HomePaths } from "./home.js";
import { isFolder } from "./place.js";
import { recover } from "./recovery.js";
import { loadWorkflow } from "./runs.js";
import { local, shownStatus } from "./show.js";
import { lockFile, readRecord, readState, runPaths, writeState } from "./store.js";
import { workflowNames, type OnBlock } from "./workflow.js";

/** One skip of a schedule's minute, and why. */
interface Skip {
  at: string;
  /** The start of the cron minute it skipped. */
  minute: string;
  reason: string;
}

/** One entry of schedule-state.json. */
interface Entry {
  /** The project's absolute path. */
  project: string;
  /** The workflow's name, as `sous schedule on` took it. */
  workflow: string;
  on: boolean;
  /** The SHA-256, in hex, of the on: block when it was turned on: hashOf. */
  hash: string;
  /** When the person last turned it on, as an ISO time. */
  since: string;
  /** The start of the last cron minute the round handled, as an ISO time. */
  handled: string;
  /** The id of the last run this schedule started. */
  lastRun?: string;
  /** The last 20 skips, oldest first. */
  skips?: Skip[];
}

/** What the round asks `deps.start` to start: the schedule's workflow in its project, for one cron minute. */
export type Fire = { project: string; workflow: string; on: OnBlock; minute: string };
/** What the round needs from main.ts: a start that gives the run's id, and a resume (stage 4). */
export type RoundDeps = { start(fire: Fire): string; resume?(id: string): Promise<void> };

/** The most skips an entry keeps. */
const SKIPS = 20;

/**
 * One round at `now`: for each entry that is on, the hold, then the last cron minute after its
 * handled, which it marks under the lock and fires unless the last run is running, waiting or
 * interrupted. Gives the ids of the runs it started. It reads the entries once, and reads each again
 * under the lock, so a `sous schedule off` or `on` during the round wins. An entry whose work throws
 * gets a skip with the error's message, and the round goes on. A run that started is in the ids
 * even when the write of its lastRun throws. A schedule-state.json that cannot be read throws a
 * Problem. With deps.resume, recovery runs after the schedules, also when they threw, and the
 * round then throws the schedules' error, or else recovery's.
 */
export async function round(home: HomePaths, now: Date, deps: RoundDeps): Promise<string[]> {
  const started: string[] = [];
  let thrown: { error: unknown } | undefined;
  try {
    for (const [index, entry] of readEntries(home).entries()) {
      // The event loop's next turn between two entries, so the beat's timer can run.
      if (index) await new Promise(setImmediate);
      if (!entry.on) continue;
      const at: { minute?: string; id?: string } = {};
      try {
        roundOne(home, entry, now, deps, at);
      } catch (error) {
        failed(home, entry, now, at.minute, messageOf(error));
      }
      if (at.id !== undefined) started.push(at.id);
    }
  } catch (error) {
    thrown = { error };
  }
  // Recovery runs after the schedules, so a run they fired is seen in this round.
  if (deps.resume) {
    try {
      await recover(home, now, deps.resume.bind(deps));
    } catch (error) {
      thrown ??= { error };
    }
  }
  if (thrown) throw thrown.error;
  return started;
}

/** The message of a thrown Error, or any other thrown value as text. */
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const sameAs = (seen: Pick<Entry, "project" | "workflow">) => (e: Entry) => e.project === seen.project && e.workflow === seen.workflow;

/** Adds a skip to the entry and keeps the last 20. */
function pushSkip(entry: Entry, skip: Skip): void {
  entry.skips = [...(entry.skips ?? []), skip].slice(-SKIPS);
}

/**
 * The round's work on one entry, `seen` as the round read it, steps 1 to 6 of "The round" in
 * DESIGN.md. It puts the cron minute it handles in `at` as soon as it has one, for the skip of an
 * error, and the id of the run it starts as soon as the start gives it, so the round learns of the
 * run even when the write after it throws.
 */
function roundOne(home: HomePaths, seen: Entry, now: Date, deps: RoundDeps, at: { minute?: string; id?: string }): void {
  const same = sameAs(seen);
  const { reason, loaded } = hold(home, seen);
  const on = loaded?.on;
  if (reason !== undefined || !on) {
    // Held: a minute that passes while held never fires later.
    const handled = minuteOf(now);
    change(home, (entries) => {
      const found = entries.find(same);
      if (!found?.on || found.hash !== seen.hash || !(Date.parse(found.handled) < handled.getTime())) return { entry: undefined, write: false };
      found.handled = handled.toISOString();
      return { entry: undefined, write: true };
    });
    return;
  }
  const read = parseCron(on.schedule);
  if (!("cron" in read)) throw new Problem(`on.schedule: ${read.problem}`);
  const due = latest(read.cron, new Date(seen.handled), now);
  if (!due) return;
  const minute = due.toISOString();
  at.minute = minute;
  const go = change(home, (entries) => {
    const found = entries.find(same);
    // Off now, or turned on again with another block: a sous schedule off or on came in between.
    // Handled at this minute or later: another process handled it.
    if (!found?.on || found.hash !== seen.hash || Date.parse(found.handled) >= due.getTime()) return { entry: false, write: false };
    found.handled = minute;
    const busy = found.lastRun === undefined ? undefined : busyWords(home, found.lastRun);
    if (busy) {
      pushSkip(found, { at: now.toISOString(), minute, reason: `Its last run ${found.lastRun} ${busy}.` });
      return { entry: false, write: true };
    }
    return { entry: true, write: true };
  });
  if (!go) return;
  // The start runs outside the lock: launchRun can take longer than the lock's ten seconds.
  let id: string;
  try {
    id = deps.start({ project: seen.project, workflow: seen.workflow, on, minute });
  } catch (error) {
    change(home, (entries) => {
      const found = entries.find(same);
      if (found) pushSkip(found, { at: now.toISOString(), minute, reason: `The run could not start: ${messageOf(error)}` });
      return { entry: undefined, write: found !== undefined };
    });
    return;
  }
  at.id = id;
  change(home, (entries) => {
    const found = entries.find(same);
    if (found) found.lastRun = id;
    return { entry: undefined, write: found !== undefined };
  });
}

/** Why the last run stops the next fire, as the skip's words, or undefined when it does not: running, waiting or interrupted. A record that does not parse throws. */
function busyWords(home: HomePaths, id: string): string | undefined {
  const record = readRecord(runPaths(home, id));
  const status = record && shownStatus(record);
  if (status === "running") return "is running";
  if (status === "waiting") return "is waiting for you";
  if (status === "interrupted") return "is interrupted";
  return undefined;
}

/**
 * The skip of an entry whose work threw, with the message as its reason. With a cron minute, the
 * entry's handled moves to it, so the next round does not try that minute again. Without one, the
 * skip takes the start of now's minute, and a skip the same as the last one is not added again.
 */
function failed(home: HomePaths, seen: Entry, now: Date, minute: string | undefined, reason: string): void {
  const same = sameAs(seen);
  change(home, (entries) => {
    const found = entries.find(same);
    if (!found) return { entry: undefined, write: false };
    const skip = { at: now.toISOString(), minute: minute ?? minuteOf(now).toISOString(), reason };
    const last = found.skips?.at(-1);
    if (minute === undefined && last?.minute === skip.minute && last.reason === reason) return { entry: undefined, write: false };
    if (minute !== undefined && Date.parse(found.handled) < Date.parse(minute)) found.handled = minute;
    pushSkip(found, skip);
    return { entry: undefined, write: true };
  });
}

/** What the list shows of an entry, and what --json prints for it. */
export interface Row {
  project: string;
  workflow: string;
  /** Absent when the file is gone. */
  file?: string;
  /** Absent when the file is gone or its block cannot be read. */
  cron?: string;
  state: "on" | "off" | "held";
  /** The hold's reason, when held. */
  held?: string;
  /** The next minute it fires, when on. */
  next?: string;
  lastRun?: { id: string; status: string };
  lastSkip?: Skip;
}

/** The home is awake while serve.json has a beat this recent. */
const AWAKE_MS = 90_000;
const NOTICE = "Nothing fires schedules now. Run sous serve, or sous service install to start it at each login.";
const WRONG_WORD = "sous schedule takes on <workflow>, off <workflow>, or nothing.";

const stateFile = (home: HomePaths) => join(home.home, "schedule-state.json");
const lockPath = (home: HomePaths) => join(home.home, "schedules.lock");

/**
 * sous schedule: `on <workflow>`, `off <workflow>`, or nothing for the list. The project is `cwd`.
 * Gives the exit code. A wrong call throws a Usage, and a schedule-state.json that cannot be read
 * a Problem.
 */
export function schedule(home: HomePaths, words: string[], json: boolean, cwd: string, out: (text: string) => void): number {
  const [word, name, ...extra] = words;
  if (word === undefined) return list(home, json, cwd, out);
  if ((word !== "on" && word !== "off") || name === undefined || extra.length) throw new Usage(WRONG_WORD);
  if (name.includes("/") || name.endsWith(".md")) throw new Usage(`sous schedule ${word} takes a workflow's name, such as triager, not a path.`);
  return word === "on" ? turnOn(home, name, json, cwd, out) : turnOff(home, name, json, cwd, out);
}

/**
 * Turns the schedule of `name` on for the project `cwd`, with the hash of its block now. An entry
 * that is on with the same hash stays as it is. Otherwise the entry gets on, the hash, since now
 * and handled the start of this minute, and keeps its last run and skips.
 */
function turnOn(home: HomePaths, name: string, json: boolean, cwd: string, out: (text: string) => void): number {
  const loaded = loadWorkflow(name, {}, cwd, home.workflows);
  if (!loaded) throw new Usage(`No workflow ${name} in ${cwd} or in ${home.workflows}.`);
  // The file's own problems, the ones a fired run reports. With a block they include binding its
  // on.inputs, as sous check does. Without one, parseWorkflow binds no inputs, so a required input
  // is no problem here, and the refusal below says the file has no schedule.
  const problems = loaded.fileProblems;
  if (problems.length) {
    // Under --json, stdout holds one object or nothing, so the problems go to stderr.
    const said = [`${loaded.file} has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}:`, ...problems.map((p) => `- ${p}`)];
    if (json) throw new Problem(said.join("\n"));
    for (const line of said) out(line);
    return 1;
  }
  if (!loaded.on) throw new Problem(`${name} has no on: block, so it has no schedule.`);
  const hash = hashOf(loaded.on);
  const now = new Date();
  const entry = change(home, (entries) => {
    const at = entries.findIndex((e) => e.project === cwd && e.workflow === name);
    const old = at === -1 ? undefined : entries[at]!;
    if (old?.on && old.hash === hash) return { entry: old, write: false };
    const fresh: Entry = { ...old, project: cwd, workflow: name, on: true, hash, since: now.toISOString(), handled: minuteOf(now).toISOString() };
    if (old) entries[at] = fresh;
    else entries.push(fresh);
    return { entry: fresh, write: true };
  });
  if (json) {
    out(JSON.stringify(rowOf(home, entry, now), null, 2));
    return 0;
  }
  const read = parseCron(loaded.on.schedule);
  const at = "cron" in read ? next(read.cron, now) : undefined;
  out(`The schedule of ${name} is on in ${cwd}.${at ? ` It runs next at ${local(at)}.` : ""}`);
  if (!awake(home, now)) out(NOTICE);
  return 0;
}

/** Turns the schedule of `name` off for the project `cwd`, and keeps the rest of its entry. With no entry, or one that is off, nothing changes. */
function turnOff(home: HomePaths, name: string, json: boolean, cwd: string, out: (text: string) => void): number {
  const entry = change(home, (entries) => {
    const found = entries.find((e) => e.project === cwd && e.workflow === name);
    if (!found?.on) return { entry: found, write: false };
    found.on = false;
    return { entry: found, write: true };
  });
  if (json) out(JSON.stringify(rowOf(home, entry ?? { project: cwd, workflow: name, on: false }, new Date()), null, 2));
  else out(`The schedule of ${name} is off in ${cwd}.`);
  return 0;
}

/**
 * The list: each entry in the order of schedule-state.json, then each workflow of `cwd` and of the
 * home with a block and no entry for `cwd`, as off. Under the text, the awake notice when an entry
 * is on and nothing is awake.
 */
function list(home: HomePaths, json: boolean, cwd: string, out: (text: string) => void): number {
  const entries = readEntries(home);
  const now = new Date();
  const rows = entries.map((entry) => rowOf(home, entry, now));
  for (const name of workflowNames(cwd, home.workflows)) {
    if (entries.some((e) => e.project === cwd && e.workflow === name)) continue;
    if (loadWorkflow(name, {}, cwd, home.workflows)?.on) rows.push(rowOf(home, { project: cwd, workflow: name, on: false }, now));
  }
  const up = awake(home, now);
  if (json) {
    out(JSON.stringify({ awake: up, schedules: rows }, null, 2));
    return 0;
  }
  if (!rows.length) out("No schedules.");
  for (const row of rows) out(lineOf(row));
  if (entries.some((e) => e.on) && !up) out(NOTICE);
  return 0;
}

/** A row of the list as its line of text. */
function lineOf(row: Row): string {
  const state = row.state === "on" && row.next ? `on, next at ${local(new Date(row.next))}` : row.state;
  const parts = [`${row.workflow} in ${shown(row.project)}${row.cron === undefined ? "" : `, ${row.cron}`}: ${state}.`];
  if (row.lastRun) parts.push(row.lastRun.status === "unreadable" ? `Its last run ${row.lastRun.id} cannot be read.` : `Its last run ${row.lastRun.id} is ${row.lastRun.status}.`);
  if (row.held !== undefined) parts.push(row.held);
  else if (row.lastSkip) parts.push(`Skipped ${local(new Date(row.lastSkip.minute))}: ${row.lastSkip.reason}`);
  return parts.join(" ");
}

/**
 * Runs `edit` on the entries under the lock, and writes them when it says to, with the file's other
 * top-level keys as they were. Gives the entry it gives.
 */
function change<T>(home: HomePaths, edit: (entries: Entry[]) => { entry: T; write: boolean }): T {
  return lockFile(lockPath(home), "the schedules", () => {
    const data = readData(home);
    const { entry, write } = edit(data.schedules);
    if (write) writeState(stateFile(home), data);
    return entry;
  });
}

/** The entries of schedule-state.json, none when it is missing. A file that does not parse, or of the wrong shape, throws a Problem. */
function readEntries(home: HomePaths): Entry[] {
  return readData(home).schedules;
}

/** The data of schedule-state.json, with no entry when it is missing. A file that does not parse, or of the wrong shape, throws a Problem. */
function readData(home: HomePaths): { schedules: Entry[] } & Record<string, unknown> {
  const file = stateFile(home);
  let data: unknown;
  try {
    data = readState(file);
  } catch (error) {
    throw new Problem(`${file} cannot be read: ${(error as Error).message.replace(/\.$/, "")}.`);
  }
  if (data === undefined) return { schedules: [] };
  const wrong = shapeProblem(data);
  if (wrong) throw new Problem(`${file} cannot be read: ${wrong}.`);
  return data as { schedules: Entry[] } & Record<string, unknown>;
}

const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What is wrong with the shape of schedule-state.json's data, or undefined. */
function shapeProblem(data: unknown): string | undefined {
  if (!isMap(data) || !Array.isArray(data.schedules)) return "it must be an object whose schedules key is a list";
  for (const [index, entry] of data.schedules.entries()) {
    const where = `its entry ${index + 1}`;
    if (!isMap(entry)) return `${where} is not an object`;
    for (const key of ["project", "workflow", "hash", "since", "handled"]) if (typeof entry[key] !== "string") return `${where} has no ${key} text`;
    if (typeof entry.on !== "boolean") return `${where} has no on of true or false`;
    if (entry.lastRun !== undefined && typeof entry.lastRun !== "string") return `${where} has a lastRun that is not text`;
    const skip = (s: unknown) => isMap(s) && typeof s.at === "string" && typeof s.minute === "string" && typeof s.reason === "string";
    if (entry.skips !== undefined && !(Array.isArray(entry.skips) && entry.skips.every(skip))) return `${where} has skips that are not a list of at, minute and reason`;
  }
  return undefined;
}

/** A value with the keys of each map in order, at every level. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isMap(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

/** The SHA-256, in hex, of the block as JSON with its keys sorted, so only a change of a value changes it. */
function hashOf(on: OnBlock): string {
  return createHash("sha256").update(JSON.stringify(sortKeys(on))).digest("hex");
}

type Loaded = NonNullable<ReturnType<typeof loadWorkflow>>;

/**
 * Why an entry that is on is held now, worked out from its files, with its file as loadWorkflow
 * reads it when there is one. No reason means it is not held. A problem elsewhere in the file,
 * with the block unchanged, is not a hold.
 */
function hold(home: HomePaths, entry: Pick<Entry, "project" | "workflow" | "hash">): { reason?: string; loaded?: Loaded } {
  const { project, workflow } = entry;
  if (!isFolder(project)) return { reason: `The project folder ${shown(project)} is gone.` };
  const loaded = loadWorkflow(workflow, {}, project, home.workflows);
  if (!loaded) return { reason: `No workflow ${workflow} in ${shown(project)} or in ${shown(home.workflows)}.` };
  if (!loaded.frontmatter) return { reason: `The frontmatter of ${workflow} cannot be read, so neither can its schedule. ${loaded.problems[0]}`, loaded };
  if (!loaded.on || hashOf(loaded.on) !== entry.hash) {
    return { reason: `The on: block of ${workflow} changed since it was turned on. Run sous schedule on ${workflow} in ${shown(project)} to accept it.`, loaded };
  }
  return { loaded };
}

/** What the list shows of an entry at `now`. An entry that is off is never held. */
function rowOf(home: HomePaths, entry: Pick<Entry, "project" | "workflow" | "on"> & Partial<Entry>, now: Date): Row {
  let loaded: Loaded | undefined;
  let held: string | undefined;
  if (entry.on) ({ loaded, reason: held } = hold(home, { project: entry.project, workflow: entry.workflow, hash: entry.hash ?? "" }));
  else loaded = loadWorkflow(entry.workflow, {}, entry.project, home.workflows);
  const cron = loaded?.on?.schedule;
  const state = !entry.on ? "off" : held === undefined ? "on" : "held";
  const row: Row = { project: entry.project, workflow: entry.workflow, ...(loaded ? { file: loaded.file } : {}), ...(cron !== undefined ? { cron } : {}), state };
  if (held !== undefined) row.held = held;
  if (state === "on" && cron !== undefined) {
    const read = parseCron(cron);
    const at = "cron" in read ? next(read.cron, now) : undefined;
    if (at) row.next = at.toISOString();
  }
  if (entry.lastRun !== undefined) {
    let status: string;
    try {
      const record = readRecord(runPaths(home, entry.lastRun));
      status = record ? shownStatus(record) : "gone";
    } catch {
      // One record that does not parse never stops the list.
      status = "unreadable";
    }
    row.lastRun = { id: entry.lastRun, status };
  }
  const skip = entry.skips?.at(-1);
  if (skip) row.lastSkip = skip;
  return row;
}

/** The serve.json of a `sous serve` whose beat is under 90 seconds old at `now`, or null. */
export function awake(home: HomePaths, now: Date): { at: string; url: string } | null {
  let data: unknown;
  try {
    data = readState(join(home.home, "serve.json"));
  } catch {
    return null;
  }
  if (!isMap(data) || typeof data.beat !== "string") return null;
  if (!(now.getTime() - Date.parse(data.beat) < AWAKE_MS)) return null;
  return { at: data.beat, url: typeof data.url === "string" ? data.url : "" };
}

/** The start of the minute of `at`. */
const minuteOf = (at: Date) => new Date(Math.floor(at.getTime() / 60_000) * 60_000);

/** A path under the person's home folder as ~/..., and any other path as it is. A home of / or none shortens nothing. */
function shown(path: string): string {
  const base = userHome().replace(/\/+$/, "");
  if (!base) return path;
  if (path === base) return "~";
  return path.startsWith(`${base}/`) ? `~${path.slice(base.length)}` : path;
}

/** Next's order: by next time, then a row on with no next time, then the held rows, each group in the order it came. */
function byNext(a: Row, b: Row): number {
  const rank = (row: Row) => (row.state === "held" ? 2 : row.next === undefined ? 1 : 0);
  return rank(a) - rank(b) || (rank(a) === 0 ? Date.parse(a.next!) - Date.parse(b.next!) : 0);
}

/**
 * The rows of the entries that are on, for Home's Next at `now`: by next time, held rows last. A
 * schedule-state.json that cannot be read gives no rows and its Problem's message, and never
 * throws.
 */
export function scheduleRows(home: HomePaths, now: Date): { rows: Row[]; problem?: string } {
  let entries: Entry[];
  try {
    entries = readEntries(home);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return { rows: [], problem: error.message };
  }
  const rows = entries.filter((entry) => entry.on).map((entry) => rowOf(home, entry, now));
  return { rows: rows.sort(byNext) };
}

/**
 * The rows of every entry, on or off, whose workflow name resolves to `file` from its project, as
 * loadWorkflow finds it, in the order of schedule-state.json. A project's own file of that name
 * wins over the home folder's, so the home folder's workflow gets no row for that project. A
 * schedule-state.json that cannot be read throws a Problem.
 */
export function rowsFor(home: HomePaths, file: string, now: Date): Row[] {
  return readEntries(home)
    .filter((entry) => loadWorkflow(entry.workflow, {}, entry.project, home.workflows)?.file === file)
    .map((entry) => rowOf(home, entry, now));
}

/**
 * The page's schedule action: sous schedule on or off with --json, in `project`. The project must
 * be one of `known`, the folders the page knows, or have an entry in schedule-state.json. The page
 * knows a project with an entry whose folder exists (decision 71), and this check adds the ones
 * whose folder is gone, so such an entry can still be turned off (decision 65). Another throws a
 * Usage, as a start's does.
 */
export function scheduleFromPage(home: HomePaths, request: { project: string; workflow: string; on: boolean }, known: string[], out: (text: string) => void): number {
  const { project, workflow, on } = request;
  if (!known.includes(project) && !scheduledProjects(home).includes(project)) throw new Usage(`There is no known project at ${project}.`);
  return schedule(home, [on ? "on" : "off", workflow], true, project, out);
}

/** The projects that have an entry in schedule-state.json, on or off, each once. A schedule-state.json that cannot be read gives none, and never throws. */
export function scheduledProjects(home: HomePaths): string[] {
  try {
    return [...new Set(readEntries(home).map((entry) => entry.project))];
  } catch (error) {
    if (error instanceof Problem) return [];
    throw error;
  }
}
