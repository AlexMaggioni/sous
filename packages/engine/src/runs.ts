// The run functions that make a run (design 6.1 and 17.2, triggers design 8.6 and 9.3), and the
// ones that end what a dead worker left and discard a run. dispatch.ts starts every run and every
// worker, and calls these in turn. A start is checked first: the project folder, the env file, a
// parallel step's commit, the attached files and the scripts. A run that begins now gets its place
// and its record at once. A run that waits for a slot gets a queued record with no place, and its
// begin makes the place later, from the latest commit or the fetched one. A run whose plan has a
// parallel step, at any depth, starts only in a git repository with a commit, since each branch
// gets a worktree (8.2). Discard runs the project's teardown in each worktree before it removes the
// worktree (6.9).

import type { Discarded } from "@sous-run/sdk";
import { existsSync, mkdtempSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { Missing, Problem } from "./errors.js";
import { appendEvents } from "./events.js";
import { ensureHome, type HomePaths } from "./home.js";
import { alive, newRunId } from "./lock.js";
import { copyInto, createNotes, hasCommit, inRepository, isFolder, makePlace, removePlace } from "./place.js";
import type { Plan, SessionSettings } from "./plan.js";
import type { RunRecord } from "./record.js";
import type { Fetched } from "./remote.js";
import { placeEnv } from "./script-runs.js";
import { endOut, planScripts, readCopies, runScript, scriptLine, writeCopies, type Copies } from "./scripts.js";
import { hasParallel } from "./state.js";
import { createRun, runPaths, readRecord, updateRecord, withRun, type RunPaths } from "./store.js";
import { PARALLEL_NO_COMMIT, setupFailed } from "./words.js";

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
  /** The run's id, for a start that needed it before the run existed, such as a fetch. Left out, a new one. */
  id?: string;
  /** For a run `from` a remote: the remote, and the branch asked for. Left out, the remote's default branch. */
  from?: { remote: string; branch?: string };
  /** Files for the run, each written to <run>/attached/<name>. A name is a plain file name. */
  files?: { name: string; text: string; about?: string }[];
  /** The run's tags, by key. */
  tags?: Record<string, string>;
  /** A group the run is in beside its project, with the cap the start asks for. */
  group?: { name: string; cap: number };
}

/** The sentence that refuses `place: folder` for a run `from` a remote. */
export const FROM_FOLDER = "A run `from` a remote works in a worktree of its own, so it does not take `place: folder`.";

/** True for a name an attached file may have: not empty, not . or .., with no / and no NUL. */
const isPlainName = (name: string): boolean => name !== "" && name !== "." && name !== ".." && !/[/\0]/.test(name);

/** The most bytes a file system takes in one name. */
const NAME_BYTES = 255;

/**
 * The sentence that refuses the names of a run's attached files, or undefined when each one is
 * fine. A name is a plain file name of at most 255 bytes. Two names that differ only by case or by
 * Unicode form are refused, since a file system that ignores case, as macOS's does, keeps one file.
 */
export function attachedProblem(files: { name: string }[]): string | undefined {
  const seen = new Map<string, string>();
  for (const { name } of files) {
    if (!isPlainName(name)) return `The attached file name ${JSON.stringify(name)} is not a plain file name. A name is not empty, has no /, and is not . or ..`;
    if (Buffer.byteLength(name) > NAME_BYTES) return `The attached file name ${JSON.stringify(name)} is longer than ${NAME_BYTES} bytes, which a file system does not take.`;
    const key = name.normalize("NFC").toLowerCase();
    const before = seen.get(key);
    if (before === name) return `Two attached files are named ${JSON.stringify(name)}.`;
    if (before !== undefined) return `The attached files ${JSON.stringify(before)} and ${JSON.stringify(name)} differ only by case or by Unicode form, and a file system that ignores case keeps one of them.`;
    seen.set(key, name);
  }
  return undefined;
}

/**
 * Writes the attached files into a new folder of the home, before the run has a folder or a
 * place, and gives that folder, or undefined when there are none. A file is never written over
 * another. Two names attachedProblem passes can still be one file here, such as ς and σ on a file
 * system that ignores case: the folder goes, and a Problem names the two.
 */
function stageAttached(home: HomePaths, files: { name: string; text: string }[]): string | undefined {
  if (!files.length) return undefined;
  const folder = mkdtempSync(join(home.home, "attaching-"));
  const written: string[] = [];
  try {
    for (const file of files) {
      const path = join(folder, file.name);
      try {
        writeFileSync(path, file.text, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const same = written.find((name) => statSync(join(folder, name)).ino === statSync(path).ino) ?? file.name;
        throw new Problem(`The attached files ${JSON.stringify(same)} and ${JSON.stringify(file.name)} are one file on this file system, which ignores case or Unicode form here.`);
      }
      written.push(file.name);
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return folder;
}

/** Moves the staged attached files into the run's folder, as <run>/attached. */
function placeAttached(run: RunPaths, staged: string | undefined): void {
  if (staged !== undefined) renameSync(staged, run.attached);
}

/** A start that passed the checks that need no place. */
export interface Checked {
  projectDir: string;
  envFile?: string;
  files: { name: string; text: string; about?: string }[];
  /** The scripts the run copies, as paths from the project folder. */
  paths: string[];
  /** The copies at the project's last commit, or from its folder. A run `from` a remote reads them again at the fetched commit. */
  copies: Copies;
}

/**
 * Checks a start before it has a place or a record (triggers design 9.3): the project folder, the
 * env file, a parallel step's commit, `from` with `place: folder`, the attached files' names, and
 * each script, which the project's last commit or its folder must have (choice 36). A problem
 * throws, and nothing is written.
 */
export function checkStart(home: HomePaths, plan: Plan, launch: Launch): Checked {
  ensureHome(home);
  const projectDir = resolve(launch.project);
  if (!isFolder(projectDir)) throw new Problem(`The project folder ${projectDir} is not a folder.`);
  const envFile = launch.envFile === undefined ? undefined : resolve(launch.envFile);
  if (envFile !== undefined && !existsSync(envFile)) throw new Problem(`The --env-file ${envFile} does not exist.`);
  if (hasParallel(plan) && !hasCommit(projectDir)) throw new Problem(PARALLEL_NO_COMMIT);
  if (launch.from && launch.place === "folder") throw new Problem(FROM_FOLDER);
  const files = launch.files ?? [];
  const badFiles = attachedProblem(files);
  if (badFiles !== undefined) throw new Problem(badFiles);
  const paths = scriptsOf(plan, launch.setup, launch.teardown);
  const copies = readCopies(projectDir, paths);
  return { projectDir, ...(envFile ? { envFile } : {}), files, paths, copies };
}

/** The scripts a run copies: the project's setup and teardown, and each script of the plan, each once. */
function scriptsOf(plan: Plan, setup: string | undefined, teardown: string | undefined): string[] {
  const own = [setup, teardown].filter((path): path is string => path !== undefined);
  return [...new Set([...own, ...planScripts(plan)])];
}

/** The place a start asks for: a worktree for a run `from` a remote or a project with a commit, else the project folder. */
const wantedPlace = (launch: Launch, projectDir: string): "worktree" | "folder" => (launch.from ? "worktree" : (launch.place ?? (hasCommit(projectDir) ? "worktree" : "folder")));

/** The parts of a record that a run's place does not decide. */
function recordBase(id: string, plan: Plan, launch: Launch, checked: Checked): Omit<RunRecord, "status" | "folder" | "place" | "worktrees"> {
  const copy = [...new Set(launch.copy ?? [])];
  const { files } = checked;
  return {
    format: "steps-1",
    id,
    createdAt: new Date().toISOString(),
    title: launch.title ?? plan.name,
    projectDir: checked.projectDir,
    ...(launch.workflow ? { workflow: launch.workflow } : {}),
    inputs: launch.inputs ?? {},
    plan,
    ...(launch.handsOff ? { handsOff: true as const } : {}),
    ...(launch.overseer ? { overseer: launch.overseer } : {}),
    ...(checked.envFile ? { envFile: checked.envFile } : {}),
    ...(files.length ? { attached: files.map((file) => ({ name: file.name, ...(file.about !== undefined ? { about: file.about } : {}) })) } : {}),
    ...(launch.tags && Object.keys(launch.tags).length ? { tags: launch.tags } : {}),
    ...(copy.length ? { copy } : {}),
    ...(launch.setup ? { setup: launch.setup } : {}),
    ...(launch.teardown ? { teardown: launch.teardown } : {}),
    ...(launch.group ? { group: launch.group } : {}),
  };
}

/**
 * Writes the record of a run that waits for a slot (triggers design 8.6): the status `queued`,
 * with a `queued` status event, and the attached files. It has no place yet: its folder is the
 * project folder, and `start` keeps the place and the `from` asked for, which its begin needs.
 */
export function writeQueued(home: HomePaths, plan: Plan, launch: Launch, checked: Checked): RunRecord {
  const id = launch.id ?? newRunId();
  const staged = stageAttached(home, checked.files);
  const wanted = wantedPlace(launch, checked.projectDir);
  const record: RunRecord = {
    ...recordBase(id, plan, launch, checked),
    status: "queued",
    folder: checked.projectDir,
    place: wanted,
    start: { place: wanted, ...(launch.from ? { from: launch.from } : {}) },
    worktrees: [],
  };
  const run = runPaths(home, id);
  let created = false;
  try {
    createRun(run, record);
    created = true;
    placeAttached(run, staged);
  } catch (error) {
    if (staged !== undefined) rmSync(staged, { recursive: true, force: true });
    if (created) rmSync(run.dir, { recursive: true, force: true });
    throw error;
  }
  appendEvents(run, [{ kind: "status", frame: "", status: "queued" }]);
  return record;
}

/** The notes of a run's start: each script copied from the project folder, and each file to copy that the project lacks. */
function startNotes(run: RunPaths, copies: Copies, missing: string[]): void {
  const notes = [...copies.notes, ...missing.map((path) => `The project has no ${path}, so sous did not copy it into the worktree.`)];
  if (notes.length) appendEvents(run, notes.map((text) => ({ kind: "note" as const, frame: "", text })));
}

/**
 * Makes the place and the record of a run that begins now, with the status `running` and no
 * worker yet. A run `from` a remote reads its copies at the `fetched` commit and makes its worktree
 * from it. The attached files are written before the place, so a clash leaves no run.
 */
export function makeRun(home: HomePaths, plan: Plan, launch: Launch, checked: Checked, fetched?: Fetched): RunRecord {
  const { projectDir } = checked;
  const copies = fetched ? readCopies(projectDir, checked.paths, fetched.commit) : checked.copies;
  const id = launch.id ?? newRunId();
  const staged = stageAttached(home, checked.files);
  let made: { folder: string; place: "worktree" | "folder"; branch?: string } | undefined;
  let created = false;
  try {
    const place = makePlace(id, projectDir, home.worktrees, wantedPlace(launch, projectDir), fetched?.commit);
    made = place;
    const missing = place.place === "worktree" ? copyInto(projectDir, place.folder, launch.copy ?? []) : [];
    createNotes(place.folder);
    const record: RunRecord = {
      ...recordBase(id, plan, launch, checked),
      status: "running",
      folder: place.folder,
      place: place.place,
      ...(place.branch ? { branch: place.branch } : {}),
      ...(copies.commit ? { startCommit: copies.commit } : {}),
      ...(launch.from && fetched ? { from: { remote: launch.from.remote, branch: fetched.branch } } : {}),
      worktrees: place.branch ? [{ folder: join(home.worktrees, id), branch: place.branch }] : [],
    };
    const run = runPaths(home, id);
    createRun(run, record);
    created = true;
    placeAttached(run, staged);
    writeCopies(run.scripts, copies);
    startNotes(run, copies, missing);
    return record;
  } catch (error) {
    if (staged !== undefined) rmSync(staged, { recursive: true, force: true });
    if (made?.branch) removePlace(projectDir, home.worktrees, id, made.branch);
    // Only what this call made goes: a run that holds the id already keeps its folder.
    if (created) rmSync(runPaths(home, id).dir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * Throws the problem that stops the begin of a queued run (triggers design 9.3): its project folder
 * is gone, with the start's sentence, or the worktree it wants is in a repository with no commit to
 * start from. A folder in no repository works in place, as makePlace decides. A run `from` a remote
 * gets its commit from the fetch.
 */
export function checkBegin(record: RunRecord): void {
  const { projectDir } = record;
  if (!isFolder(projectDir)) throw new Problem(`The project folder ${projectDir} is not a folder.`);
  if (record.start?.place === "worktree" && !record.start.from && inRepository(projectDir) && !hasCommit(projectDir)) {
    throw new Problem(`The project folder ${projectDir} has no git commit, so sous cannot make the run's worktree.`);
  }
}

/**
 * Makes the place of a queued run that never began, under the run's lock, as its begin does: the
 * copies and the worktree come from the `fetched` commit, else from the project's latest commit
 * now. It sets the folder, the place, the branch, the worktrees and startCommit, and removes
 * `start`. A run that began before, or that holds no `start`, keeps its place. A problem of
 * checkBegin throws before anything is made. A step that throws after the worktree is made removes
 * the worktree and its branch, and the record keeps `start`, so a resume begins the run again.
 */
export function beginPlace(home: HomePaths, id: string, fetched?: Fetched): void {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record?.start) return;
  checkBegin(record);
  const { projectDir } = record;
  const copies = readCopies(projectDir, scriptsOf(record.plan, record.setup, record.teardown), fetched?.commit);
  const place = makePlace(id, projectDir, home.worktrees, record.start.place, fetched?.commit ?? copies.commit);
  const remote = record.start.from?.remote;
  let missing: string[];
  try {
    missing = place.place === "worktree" ? copyInto(projectDir, place.folder, record.copy ?? []) : [];
    createNotes(place.folder);
    writeCopies(run.scripts, copies);
    updateRecord(run, (now) => {
      delete now.start;
      now.folder = place.folder;
      now.place = place.place;
      if (place.branch) now.branch = place.branch;
      if (copies.commit) now.startCommit = copies.commit;
      if (remote !== undefined && fetched) now.from = { remote, branch: fetched.branch };
      now.worktrees = place.branch ? [{ folder: join(home.worktrees, id), branch: place.branch }] : [];
    });
  } catch (error) {
    if (place.branch) {
      try {
        removePlace(projectDir, home.worktrees, id, place.branch);
      } catch {
        // The begin's own error says more. Discard tries the worktree again.
      }
    }
    throw error;
  }
  startNotes(run, copies, missing);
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
 * gives a note for each one that failed (6.9). A line marked unmade has no worktree (decision 124).
 */
async function tearDown(home: HomePaths, record: RunRecord): Promise<string[]> {
  const run = runPaths(home, record.id);
  if (record.teardown === undefined || !existsSync(join(run.scripts, record.teardown))) return [];
  const script = { script: record.teardown, args: [] };
  const notes: string[] = [];
  for (const one of record.worktrees) {
    if (one.unmade || !isFolder(one.folder)) continue;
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
  // A line marked unmade holds a name only: the run made no folder or branch for it (decision 124).
  for (const one of record.worktrees) if (!one.unmade) removePlace(record.projectDir, home.worktrees, basename(one.folder), one.branch);
  rmSync(run.dir, { recursive: true, force: true });
  return { notes: torn };
}
