// The schedules of a home: <home>/schedules.json, with one entry per project and workflow, `sous
// schedule on` and `off`, which turn one on and off for the project of the current folder, `sous
// schedule`, which lists them, and the hold of an entry whose file changed.
//
// Pure: it reads and writes files only through store.ts, runs.ts and place.ts. The state file
// changes only under the lock <home>/schedules.lock. Nothing stores the hold: it is worked out
// from the files each time.

import { createHash } from "node:crypto";
import { join } from "node:path";
import { next, parseCron } from "./cron.js";
import { Problem, Usage } from "./errors.js";
import { userHome, type HomePaths } from "./home.js";
import { isFolder } from "./place.js";
import { loadWorkflow } from "./runs.js";
import { shownStatus } from "./show.js";
import { lockFile, readRecord, readState, runPaths, writeState } from "./store.js";
import { workflowNames, type OnBlock } from "./workflow.js";

/** One skip of a schedule's minute, and why. */
interface Skip {
  at: string;
  /** The start of the cron minute it skipped. */
  minute: string;
  reason: string;
}

/** One entry of schedules.json. */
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

/** What the list shows of an entry, and what --json prints for it. */
interface Row {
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

const stateFile = (home: HomePaths) => join(home.home, "schedules.json");
const lockPath = (home: HomePaths) => join(home.home, "schedules.lock");

/**
 * sous schedule: `on <workflow>`, `off <workflow>`, or nothing for the list. The project is `cwd`.
 * Gives the exit code. A wrong call throws a Usage, and a schedules.json that cannot be read a
 * Problem.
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
  // As sous check: a file with a block is checked with its on.inputs, which parseWorkflow binds.
  const problems = loaded.on ? loaded.fileProblems : loaded.problems;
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
 * The list: each entry in the order of schedules.json, then each workflow of `cwd` and of the home
 * with a block and no entry for `cwd`, as off. Under the text, the awake notice when an entry is on
 * and nothing is awake.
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
  if (row.lastRun) parts.push(`Its last run ${row.lastRun.id} is ${row.lastRun.status}.`);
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

/** The entries of schedules.json, none when it is missing. A file that does not parse, or of the wrong shape, throws a Problem. */
function readEntries(home: HomePaths): Entry[] {
  return readData(home).schedules;
}

/** The data of schedules.json, with no entry when it is missing. A file that does not parse, or of the wrong shape, throws a Problem. */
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

/** What is wrong with the shape of schedules.json's data, or undefined. */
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
    const record = readRecord(runPaths(home, entry.lastRun));
    row.lastRun = { id: entry.lastRun, status: record ? shownStatus(record) : "gone" };
  }
  const skip = entry.skips?.at(-1);
  if (skip) row.lastSkip = skip;
  return row;
}

/** The serve.json of a `sous serve` whose beat is under 90 seconds old at `now`, or null. */
function awake(home: HomePaths, now: Date): { at: string; url: string } | null {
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

/** A time in local time as YYYY-MM-DD HH:MM. */
function local(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** A path under the person's home folder as ~/..., and any other path as it is. A home of / or none shortens nothing. */
function shown(path: string): string {
  const base = userHome().replace(/\/+$/, "");
  if (!base) return path;
  if (path === base) return "~";
  return path.startsWith(`${base}/`) ? `~${path.slice(base.length)}` : path;
}
