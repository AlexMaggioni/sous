// A run on disk, in <home>/runs/<id>/:
//
// - run.json: the run's record, rewritten whole through a temp file and a rename.
// - messages.jsonl: the thread, append-only. A line is a message, a read marker { read: seq }, a
//   route's command that failed { failed: { run, code, output, ms }, from, to }, or a question to
//   the person that a hands-off run refused { nobody: question, from }, or a note from sous itself
//   { note }, such as a file that `copy` could not find. One message, flagged brief, is the brief.
// - members.json: each member's session id and program, whether a turn of it runs, and whether the
//   person holds its session.
// - transcripts/<member>.jsonl: each member's history entries, as the harness gives them, each with
//   the number of the turn it came from.
// - worker.log: what the worker printed.
// - lock: there while a process changes the run's files. It holds that process's id, the time it
//   took the lock and a count. The process writes it to lock.<pid>.tmp first.
//
// The worker and the commands both write a run's files, so every change goes through locked().
//
// The home also has state files of its own, such as schedule-state.json. readState and writeState
// read and write one whole, and lockFile takes the same kind of lock on any lock path, such as
// <home>/schedules.lock.

import type { Avatar } from "@sous-run/view";
import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { HomePaths } from "./home.js";
import { PERSON, type Team } from "./workflow.js";

export interface RunPaths {
  id: string;
  dir: string;
  record: string;
  messages: string;
  members: string;
  transcripts: string;
  workerLog: string;
  lock: string;
}

export type RunStatus = "running" | "waiting" | "done" | "failed" | "stopped";

/** A member's agent file, as the run resolved it when it started. */
export interface ResolvedAgent {
  program: "claude" | "codex";
  /** The agent file, or undefined for a plain session. */
  file?: string;
  instructions?: string;
  model?: string;
  effort?: string;
  tools?: { allow?: string[]; deny?: string[] };
  /** The agent file's avatar, from avatar.ts readAvatar, picked keys included. run.json keeps it, so a run shows the avatar it started with. */
  avatar?: Avatar;
}

export interface RunRecord {
  id: string;
  status: RunStatus;
  createdAt: string;
  endedAt?: string;
  /** The worker's process id, once it started. */
  pid?: number;
  /** Where sous run was typed. */
  projectDir: string;
  /** Where the members work: the run's worktree, or the project folder. */
  folder: string;
  place: "worktree" | "folder";
  branch?: string;
  /** The workflow file and its name, when the run came from one. */
  workflow?: { name: string; file: string };
  inputs: Record<string, string>;
  /** The run's brief: the prompt, or the workflow's body with its inputs filled in. */
  brief: string;
  team: Team;
  agents: Record<string, ResolvedAgent>;
  /** The message handed to done. */
  result?: string;
  /** Why the run failed or stopped. */
  reason?: string;
  /** Started with --hands-off: nobody answers a question to the person. */
  handsOff?: boolean;
  /** The member that answers in the person's place, from --overseer. */
  overseer?: string;
  /** A member that waits for its program's usage limit to reset, and until when. */
  limit?: { member: string; until: string };
  /** The absolute path of the file `sous run --env-file` named. Each turn and command reads it. */
  envFile?: string;
  /** sous added the member setup, which readies the new worktree before the team starts. */
  setup?: true;
  /** The helper runs the members started, in order. delivered: the end time of the helper's ending its starter got. */
  helpers?: Helper[];
  /** For a helper run: the run and the member that started it, the helper's name there, and the starter's one line on why, when it gave one. */
  parent?: RunMember & { name: string; why?: string };
  /** The files git ignores that a new worktree gets: the workflow's `copy` and the project's. */
  copy?: string[];
  /** The schedule that started the run: its project, its workflow and the cron minute it fired for, as a UTC ISO time. */
  schedule?: { project: string; workflow: string; minute: string };
}

/** A member of a run: one that sent a message with its sous tell, or that asks in a helper. */
export interface RunMember {
  run: string;
  member: string;
}

/** A helper run a member started with the start tool. */
export interface Helper {
  id: string;
  /** The helper's name in its starter's run: the name it was started with, or that name and a number. */
  name: string;
  /** The member that started it, which gets its result. */
  member: string;
  /** The endedAt of the helper's last ending that went to the member as a message. */
  delivered?: string;
  /** The seq, in the helper's thread, of the last question to the person that went to the member as a message. */
  asked?: number;
}

/** A route's command result, kept on the message it let through or on a line of its own when it failed. */
export interface CommandResult {
  run: string;
  code: number;
  output: string;
  ms: number;
}

export interface Message {
  seq: number;
  from: string;
  to: string;
  text: string;
  /** The route's command, when the route has one. */
  command?: CommandResult;
  at: string;
  /** The receiver's program has it. */
  read: boolean;
  /** A message to the person on a route that needs the person's approval. */
  approval?: true;
  /** It went into a turn that ran, rather than starting a turn of its own. */
  steered?: true;
  /** The run's brief, to the start member, whose turn gets it as its exact prompt. */
  brief?: true;
  /** One of a send to several members: the seq of the send's first line, on each line after it. */
  group?: number;
  /** A tell from a member, whose from stays the person, or a helper's question sent on to its starter, from the helper's name: the run and the member it came from. */
  by?: RunMember;
}

/** A route's command that failed, so no message went. */
export interface FailedCommand {
  from: string;
  to: string;
  command: CommandResult;
  at: string;
}

/**
 * A question to the person that a hands-off run refused, so the agent went on alone. For a
 * helper's question, starter is the member that started the helper, which answers in the
 * person's place.
 */
export interface Refused {
  from: string;
  nobody: string;
  starter?: string;
  at: string;
}

/** Something sous itself says in the thread, such as a file it could not copy. */
export interface Note {
  note: string;
  at: string;
}

export type ThreadItem = Message | FailedCommand | Refused | Note;

export interface MemberState {
  sessionId?: string;
  /** The program's own folder, where its session files are. */
  programFolder?: string;
  /** A turn of the member runs now. */
  running?: boolean;
  /** The session got the brief, so later turns in it do not repeat it. */
  briefed?: boolean;
  /** The turns that ended. */
  turns?: number;
  /** The number of the member's latest turn, from 1, with the turns a stop or a limit cut. */
  turn?: number;
  /** The member's work was cut, so its next turn is `Continue the task.` in its session. */
  goOn?: boolean;
  /** The member's running work holds an accepted handoff. */
  handed?: boolean;
  /** The process group of a route's command that runs now. */
  commandPid?: number;
  /** The person holds the session, from sous join in process pid. given: the worker let it go. */
  hold?: { pid: number; given?: boolean };
  /** The member's work ended without a handoff while its helpers ran. It goes on with their results. */
  waits?: true;
  /** The member's own folder, from `place: worktree`, made at its first turn, and the worktree's branch. */
  folder?: string;
  branch?: string;
}

/** The paths of run `id` in the home's runs folder. A helper's run is next to its starter's. */
export function runPaths(home: Pick<HomePaths, "runs">, id: string): RunPaths {
  const dir = join(home.runs, id);
  return {
    id,
    dir,
    record: join(dir, "run.json"),
    messages: join(dir, "messages.jsonl"),
    members: join(dir, "members.json"),
    transcripts: join(dir, "transcripts"),
    workerLog: join(dir, "worker.log"),
    lock: join(dir, "lock"),
  };
}

/** A new run id: the time it started, then four hex digits, such as 20261203-211500-3f9a. */
export function newRunId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

/** True while a process with this id lives. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The longest a change holds a lock. A lock this old was left behind, also when a process
 * with its id lives: the process that took it may have died, and its id gone to another.
 */
const LOCK_MS = 10_000;
const pause = new Int32Array(new SharedArrayBuffer(4));
/** The locks this process holds, so a locked call inside another does not wait for itself. */
const holding = new Set<string>();
/** How many locks this process has made, so no two of its locks hold the same text. */
let made = 0;

/**
 * The text of a lock file, or undefined when there is none: a lock that was let go. Only a missing
 * lock (ENOENT) counts as let go, and a link to nothing reads as missing too. Any other read error
 * throws, such as ENOTDIR for a link to a path below a file, since a wait for that lock would never
 * end.
 */
function lockText(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * The text of a run's file, or undefined when it is not there: a file that sous discard deleted at
 * any moment, or a path below a file, such as a run id that names the .DS_Store in the runs folder.
 */
function textIfThere(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
    throw error;
  }
}

/** True when the lock with this text was left behind: its process died, or it is LOCK_MS old. */
function leftBehind(text: string): boolean {
  const [pid, at] = text.split(" ").map(Number);
  return !(Date.now() - at! < LOCK_MS) || !(pid! > 0 && alive(pid!));
}

/**
 * Removes the lock at `lock` if it still holds `text`. It moves the lock aside and reads what it
 * moved, so a lock that another process took since goes back.
 */
function removeLeftBehind(lock: string, text: string): void {
  const aside = `${lock}.${process.pid}.aside`;
  try {
    renameSync(lock, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    // If a third process takes the lock in the microseconds between the move and this link, the
    // link fails and both processes hold the lock. That needs a lock left behind and three
    // processes at it at once.
    if (lockText(aside) !== text) linkSync(aside, lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  } finally {
    rmSync(aside, { force: true });
  }
}

/**
 * Runs `change` while this process holds the run's lock, and gives what it gives. holdLock says
 * how. It makes no folder, so a change to a run whose folder is gone throws.
 */
export function locked<T>(run: RunPaths, change: () => T): T {
  return holdLock(run.lock, `run ${run.id}`, change);
}

/**
 * Gives what `change` gives, or `gone` when sous discard deleted the run before or while it ran:
 * a write into the run's folder throws once the folder is gone. An error while the run's record is
 * still there throws.
 */
export function unlessDiscarded<T>(run: RunPaths, gone: T, change: () => T): T {
  try {
    return change();
  } catch (error) {
    if (existsSync(run.record)) throw error;
    return gone;
  }
}

/** Runs `change` while this process holds the lock at `lock`, such as a state file's of the home. It makes the lock's folder when it is missing. */
export function lockFile<T>(lock: string, label: string, change: () => T): T {
  if (!holding.has(lock)) mkdirSync(dirname(lock), { recursive: true });
  return holdLock(lock, label, change);
}

/**
 * Runs `change` while this process holds the lock at `lock`, and gives what it gives. A call inside
 * another call of the same process on the same lock runs at once. `label` names what the lock
 * guards in the error of a lock that stays taken.
 *
 * The lock is a file that holds the process id, the time the lock was taken and a count. The
 * process writes it whole to a file of its own and links that to the lock's name, so a lock is never
 * there without its text. A lock whose process died, or that is LOCK_MS old, is removed, and only
 * while it holds the text that showed it was left behind. A process lets go of the lock only while
 * it holds its own text.
 */
function holdLock<T>(lock: string, label: string, change: () => T): T {
  if (holding.has(lock)) return change();
  // Twice LOCK_MS, so a waiter removes a lock left behind before it gives up.
  const end = Date.now() + 2 * LOCK_MS;
  const mine = `${lock}.${process.pid}.tmp`;
  let text = "";
  try {
    for (;;) {
      text = `${process.pid} ${Date.now()} ${++made}`;
      writeFileSync(mine, text);
      try {
        linkSync(mine, lock);
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const held = lockText(lock);
      if (held === undefined) continue;
      if (leftBehind(held)) removeLeftBehind(lock, held);
      else if (Date.now() > end) throw new Error(`The lock of ${label} stayed taken for ${(2 * LOCK_MS) / 1000} seconds, last by process ${Number.parseInt(held, 10)}: ${lock}`);
      else Atomics.wait(pause, 0, 0, 5);
    }
  } finally {
    rmSync(mine, { force: true });
  }
  holding.add(lock);
  try {
    return change();
  } finally {
    holding.delete(lock);
    // A change that took LOCK_MS may have lost the lock to another process, which keeps it.
    if (lockText(lock) === text) rmSync(lock, { force: true });
  }
}

/** A JSON file of the home, such as schedule-state.json, or undefined when there is none. Text that is not JSON throws. */
export function readState(path: string): unknown {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

/** Writes a JSON file of the home whole, through a temp file and a rename, and makes its folder when it is missing. */
export function writeState(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeJson(path, value);
}

function writeJson(file: string, value: unknown): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}

export function createRun(run: RunPaths, record: RunRecord): void {
  mkdirSync(run.transcripts, { recursive: true });
  writeJson(run.record, record);
  writeFileSync(run.messages, "");
  writeJson(run.members, {});
}

/** The run's record, or none when the run is not there. */
export function readRecord(run: RunPaths): RunRecord | undefined {
  const text = textIfThere(run.record);
  return text === undefined ? undefined : (JSON.parse(text) as RunRecord);
}

/** Changes the record under the run's lock and gives the new one. */
export function updateRecord(run: RunPaths, change: (record: RunRecord) => void): RunRecord {
  return locked(run, () => {
    const record = readRecord(run);
    if (!record) throw new Error(`Run ${run.id} has no record.`);
    change(record);
    writeJson(run.record, record);
    return record;
  });
}

/** The ids of the runs, newest first by the start time in milliseconds, then by id. */
export function listRuns(home: Pick<HomePaths, "runs">): string[] {
  if (!existsSync(home.runs)) return [];
  const started = (id: string) => {
    const createdAt = readRecord(runPaths(home, id))?.createdAt;
    const ms = createdAt === undefined ? NaN : Date.parse(createdAt);
    return Number.isNaN(ms) ? 0 : ms;
  };
  return readdirSync(home.runs)
    .filter((id) => existsSync(join(home.runs, id, "run.json")))
    .map((id) => ({ id, ms: started(id) }))
    .sort((a, b) => b.ms - a.ms || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .map(({ id }) => id);
}

type Line =
  | { seq: number; from: string; to: string; text: string; command?: CommandResult; approval?: true; brief?: true; group?: number; by?: RunMember; at: string }
  | { read: number; steered?: true; at: string }
  | { failed: CommandResult; from: string; to: string; at: string }
  | Refused
  | Note;

function lines(run: RunPaths): Line[] {
  return (textIfThere(run.messages) ?? "")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Line);
}

const append = (run: RunPaths, line: Line) => appendFileSync(run.messages, `${JSON.stringify(line)}\n`);

/** Each message with whether it was read, and how, from the read markers. */
function withMarks(all: Line[]): (line: Extract<Line, { seq: number }>) => Message {
  const marks = new Map<number, { steered?: true }>();
  for (const line of all) if ("read" in line && !marks.has(line.read)) marks.set(line.read, line);
  return (line) => {
    const mark = marks.get(line.seq);
    return { ...line, read: mark !== undefined, ...(mark?.steered ? { steered: true as const } : {}) };
  };
}

/** The thread in order, each message marked read once its receiver's program had it. */
export function readMessages(run: RunPaths): Message[] {
  const all = lines(run);
  const message = withMarks(all);
  return all.flatMap((line) => ("seq" in line ? [message(line)] : []));
}

/** The messages, the failed commands and the refused questions, in the order they happened. */
export function readThread(run: RunPaths): ThreadItem[] {
  const all = lines(run);
  const message = withMarks(all);
  return all.flatMap((line): ThreadItem[] => {
    if ("seq" in line) return [message(line)];
    if ("failed" in line) return [{ from: line.from, to: line.to, command: line.failed, at: line.at }];
    if ("nobody" in line || "note" in line) return [line];
    return [];
  });
}

/** Adds a message to the thread and gives it. The lock makes seq the count plus one. */
export function appendMessage(
  run: RunPaths,
  from: string,
  to: string,
  text: string,
  extra: { command?: CommandResult; approval?: boolean; brief?: boolean; group?: number; by?: RunMember } = {},
): Message {
  return locked(run, () => {
    const seq = lines(run).filter((line) => "seq" in line).length + 1;
    const line = {
      seq,
      from,
      to,
      text,
      ...(extra.command ? { command: extra.command } : {}),
      ...(extra.approval ? { approval: true as const } : {}),
      ...(extra.brief ? { brief: true as const } : {}),
      ...(extra.group !== undefined ? { group: extra.group } : {}),
      ...(extra.by ? { by: { run: extra.by.run, member: extra.by.member } } : {}),
      at: new Date().toISOString(),
    };
    append(run, line);
    return { ...line, read: false };
  });
}

/**
 * Adds the brief, from the person, as a message to the team's start member, unless the thread has
 * it already. A run starts with it, or, when setup readies the worktree first, adds it right after
 * the first message that reaches the start member.
 */
export function appendBrief(run: RunPaths, record: Pick<RunRecord, "team" | "brief">): void {
  locked(run, () => {
    if (readMessages(run).some((m) => m.brief)) return;
    appendMessage(run, PERSON, record.team.start, record.brief, { brief: true });
  });
}

export function appendFailedCommand(run: RunPaths, from: string, to: string, command: CommandResult): void {
  locked(run, () => append(run, { failed: command, from, to, at: new Date().toISOString() }));
}

/** Records a question to the person that nobody was there to answer, or that `starter` answers. */
export function appendRefused(run: RunPaths, from: string, question: string, starter?: string): void {
  locked(run, () => append(run, { nobody: question, from, ...(starter ? { starter } : {}), at: new Date().toISOString() }));
}

/** Adds a note from sous itself to the thread. */
export function appendNote(run: RunPaths, note: string): void {
  locked(run, () => append(run, { note, at: new Date().toISOString() }));
}

/** Marks the messages read, each once. steered: they went into a turn that ran. */
export function markRead(run: RunPaths, seqs: number[], steered = false): void {
  locked(run, () => {
    const read = new Set(readMessages(run).filter((m) => m.read).map((m) => m.seq));
    for (const seq of seqs) if (!read.has(seq)) append(run, { read: seq, ...(steered ? { steered: true as const } : {}), at: new Date().toISOString() });
  });
}

export function readMembers(run: RunPaths): Record<string, MemberState> {
  const text = textIfThere(run.members);
  return text === undefined ? {} : (JSON.parse(text) as Record<string, MemberState>);
}

/** Where the member works: its own worktree once `place: worktree` made it, else the run's folder. */
export function memberFolder(run: RunPaths, record: RunRecord, name: string): string {
  return readMembers(run)[name]?.folder ?? record.folder;
}

/** The branch the member works on: its own worktree's once `place: worktree` made it, else the run's, if any. */
function memberBranch(run: RunPaths, record: RunRecord, name: string): string | undefined {
  return readMembers(run)[name]?.branch ?? record.branch;
}

/**
 * The branch a helper with no worktree of its own works on, when it works in its starter member's
 * folder: that member's own worktree's branch, else its starter run's. A starter that works in its
 * own starter's folder with no branch passes the question up, so a helper of a council member in
 * its lead's worktree gets the lead's branch. None when a folder on the way differs, or no starter
 * has a branch.
 */
export function sharedBranch(home: Pick<HomePaths, "runs">, record: RunRecord): string | undefined {
  for (let parent = record.parent; parent; ) {
    const run = runPaths(home, parent.run);
    const starter = readRecord(run);
    if (!starter || memberFolder(run, starter, parent.member) !== record.folder) return undefined;
    const branch = memberBranch(run, starter, parent.member);
    if (branch !== undefined) return branch;
    parent = starter.parent;
  }
  return undefined;
}

/** Changes a member's state under the run's lock and gives the new one. */
export function updateMember(run: RunPaths, name: string, change: (state: MemberState) => void): MemberState {
  return locked(run, () => {
    const members = readMembers(run);
    const state = members[name] ?? {};
    change(state);
    members[name] = state;
    writeJson(run.members, members);
    return state;
  });
}

export function appendTranscript(run: RunPaths, member: string, entry: unknown): void {
  appendFileSync(join(run.transcripts, `${member}.jsonl`), `${JSON.stringify(entry)}\n`);
}

/** A line of a member's transcript: an entry of its program's history, and the turn it came from. */
export interface TranscriptLine {
  role: "user" | "assistant" | "tool";
  kind: "text" | "toolCall" | "toolResult" | "error";
  text: string;
  toolName?: string;
  isError?: boolean;
  /** The id of the program's own subagent, when the line came from one. */
  subagent?: string;
  /** Milliseconds since the epoch. */
  at: number;
  /** The member's turn, from 1. A transcript written before turns were counted has none. */
  turn?: number;
}

/**
 * The member's transcript, oldest first. With `tailBytes`, only the lines in that many bytes at the
 * end of the file, which is enough to tell what a running turn does now. A line that does not parse,
 * such as one the worker is writing, is left out.
 */
export function readTranscript(run: RunPaths, member: string, tailBytes?: number): TranscriptLine[] {
  const file = join(run.transcripts, `${member}.jsonl`);
  if (!existsSync(file)) return [];
  let text: string;
  if (tailBytes === undefined) text = readFileSync(file, "utf8");
  else {
    const fd = openSync(file, "r");
    try {
      const size = fstatSync(fd).size;
      const start = Math.max(0, size - tailBytes);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      text = buffer.toString("utf8");
      // The first line may start in the middle, so it goes.
      if (start > 0) text = text.slice(text.indexOf("\n") + 1);
    } finally {
      closeSync(fd);
    }
  }
  return text.split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      return [JSON.parse(line) as TranscriptLine];
    } catch {
      return [];
    }
  });
}
