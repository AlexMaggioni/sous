// A run on disk, in <home>/runs/<id>/:
//
// - run.json: the run's record, rewritten whole through a temp file and a rename.
// - messages.jsonl: the thread, append-only. A line is a message, a read marker { read: seq }, a
//   route's command that failed { failed: { run, code, output, ms }, from, to }, or a question to
//   the person that a hands-off run refused { nobody: question, from }.
// - members.json: each member's session id and program, whether a turn of it runs, and whether the
//   person holds its session.
// - transcripts/<member>.jsonl: each member's history entries, as the harness gives them.
// - worker.log: what the worker printed.
// - lock: there while a process changes the run's files. It holds that process's id.
//
// The worker and the commands both write a run's files, so every change goes through locked().

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { HomePaths } from "./home.js";
import type { Team } from "./workflow.js";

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
}

export interface RunRecord {
  id: string;
  status: RunStatus;
  createdAt: string;
  endedAt?: string;
  /** The worker's process id, once it started. */
  pid?: number;
  /** Where sous2 run was typed. */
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
}

/** A route's command that failed, so no message went. */
export interface FailedCommand {
  from: string;
  to: string;
  command: CommandResult;
  at: string;
}

/** A question to the person that a hands-off run refused, so the agent went on alone. */
export interface Refused {
  from: string;
  nobody: string;
  at: string;
}

export type ThreadItem = Message | FailedCommand | Refused;

export interface MemberState {
  sessionId?: string;
  /** The program's own folder, where its session files are. */
  programFolder?: string;
  /** A turn of the member runs now. */
  running?: boolean;
  /** The session got the brief, so later turns in it do not repeat it. */
  briefed?: boolean;
  turns?: number;
  /** The member's work was cut, so its next turn is `Continue the task.` in its session. */
  goOn?: boolean;
  /** The member's running work holds an accepted handoff. */
  handed?: boolean;
  /** The process group of a route's command that runs now. */
  commandPid?: number;
  /** The person holds the session, from sous2 join in process pid. given: the worker let it go. */
  hold?: { pid: number; given?: boolean };
}

export function runPaths(home: HomePaths, id: string): RunPaths {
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

/** The longest a process waits for a run's lock before it gives up. */
const LOCK_MS = 10_000;
const pause = new Int32Array(new SharedArrayBuffer(4));
/** The locks this process holds, so a locked call inside another does not wait for itself. */
const holding = new Set<string>();

/**
 * Runs `change` while this process holds the run's lock, and gives what it gives. The lock is a file
 * made with the exclusive flag, holding the process id. A lock whose process has died is removed.
 * A call inside another call of the same process runs at once.
 * Two processes that find the same dead lock at once may both remove it, which only a crash in the
 * middle of a write can cause.
 */
export function locked<T>(run: RunPaths, change: () => T): T {
  if (holding.has(run.lock)) return change();
  const end = Date.now() + LOCK_MS;
  for (;;) {
    try {
      writeFileSync(run.lock, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    let holder = NaN;
    let age = 0;
    try {
      holder = Number.parseInt(readFileSync(run.lock, "utf8"), 10);
      age = Date.now() - statSync(run.lock).mtimeMs;
    } catch {
      // The holder has just let it go.
    }
    // An empty lock is being written, unless it is old: then its process died before it wrote.
    if (Number.isNaN(holder) ? age > 1000 : !alive(holder)) rmSync(run.lock, { force: true });
    else if (Date.now() > end) throw new Error(`Process ${holder} has held the lock of run ${run.id} for ${LOCK_MS / 1000} seconds: ${run.lock}`);
    else Atomics.wait(pause, 0, 0, 5);
  }
  holding.add(run.lock);
  try {
    return change();
  } finally {
    holding.delete(run.lock);
    rmSync(run.lock, { force: true });
  }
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

export function readRecord(run: RunPaths): RunRecord | undefined {
  if (!existsSync(run.record)) return undefined;
  return JSON.parse(readFileSync(run.record, "utf8")) as RunRecord;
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
export function listRuns(home: HomePaths): string[] {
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
  | { seq: number; from: string; to: string; text: string; command?: CommandResult; approval?: true; at: string }
  | { read: number; steered?: true; at: string }
  | { failed: CommandResult; from: string; to: string; at: string }
  | Refused;

function lines(run: RunPaths): Line[] {
  if (!existsSync(run.messages)) return [];
  return readFileSync(run.messages, "utf8")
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
    if ("nobody" in line) return [line];
    return [];
  });
}

/** Adds a message to the thread and gives it. The lock makes seq the count plus one. */
export function appendMessage(run: RunPaths, from: string, to: string, text: string, extra: { command?: CommandResult; approval?: boolean } = {}): Message {
  return locked(run, () => {
    const seq = lines(run).filter((line) => "seq" in line).length + 1;
    const line = { seq, from, to, text, ...(extra.command ? { command: extra.command } : {}), ...(extra.approval ? { approval: true as const } : {}), at: new Date().toISOString() };
    append(run, line);
    return { ...line, read: false };
  });
}

export function appendFailedCommand(run: RunPaths, from: string, to: string, command: CommandResult): void {
  locked(run, () => append(run, { failed: command, from, to, at: new Date().toISOString() }));
}

/** Records a question to the person that nobody was there to answer. */
export function appendRefused(run: RunPaths, from: string, question: string): void {
  locked(run, () => append(run, { nobody: question, from, at: new Date().toISOString() }));
}

/** Marks the messages read, each once. steered: they went into a turn that ran. */
export function markRead(run: RunPaths, seqs: number[], steered = false): void {
  locked(run, () => {
    const read = new Set(readMessages(run).filter((m) => m.read).map((m) => m.seq));
    for (const seq of seqs) if (!read.has(seq)) append(run, { read: seq, ...(steered ? { steered: true as const } : {}), at: new Date().toISOString() });
  });
}

export function readMembers(run: RunPaths): Record<string, MemberState> {
  if (!existsSync(run.members)) return {};
  return JSON.parse(readFileSync(run.members, "utf8")) as Record<string, MemberState>;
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
