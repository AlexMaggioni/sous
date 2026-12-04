// A run on disk, in <home>/runs/<id>/:
//
// - run.json: the run's record, rewritten whole through a temp file and a rename.
// - messages.jsonl: the thread, append-only. A line is a message, a read marker { read: seq }, or a
//   route's command that failed { failed: { run, code, output, ms }, from, to }.
// - members.json: each member's session id and program, and whether a turn of it runs.
// - transcripts/<member>.jsonl: each member's history entries, as the harness gives them.
// - worker.log: what the worker printed.

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
}

/** A route's command that failed, so no message went. */
export interface FailedCommand {
  from: string;
  to: string;
  command: CommandResult;
  at: string;
}

export interface MemberState {
  sessionId?: string;
  /** The program's own folder, where its session files are. */
  programFolder?: string;
  /** A turn of the member runs now. */
  running?: boolean;
  /** The session got the brief, so later turns in it do not repeat it. */
  briefed?: boolean;
  turns?: number;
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
  };
}

/** A new run id: the time it started, then four hex digits, such as 20261203-211500-3f9a. */
export function newRunId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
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

/** Changes the record and gives the new one. Only one process writes a run's record at a time: the worker while it lives, else the command. */
export function updateRecord(run: RunPaths, change: (record: RunRecord) => void): RunRecord {
  const record = readRecord(run);
  if (!record) throw new Error(`Run ${run.id} has no record.`);
  change(record);
  writeJson(run.record, record);
  return record;
}

/** The ids of every run, newest first. */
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

type Line = { seq: number; from: string; to: string; text: string; command?: CommandResult; at: string } | { read: number; at: string } | { failed: CommandResult; from: string; to: string; at: string };

function lines(run: RunPaths): Line[] {
  if (!existsSync(run.messages)) return [];
  return readFileSync(run.messages, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Line);
}

const append = (run: RunPaths, line: Line) => appendFileSync(run.messages, `${JSON.stringify(line)}\n`);

/** The thread in order, each message marked read once its receiver's program had it. */
export function readMessages(run: RunPaths): Message[] {
  const messages: Message[] = [];
  const read = new Set<number>();
  for (const line of lines(run)) {
    if ("seq" in line) messages.push({ ...line, read: false });
    else if ("read" in line) read.add(line.read);
  }
  for (const message of messages) message.read = read.has(message.seq);
  return messages;
}

/** The messages and the failed commands, in the order they happened. */
export function readThread(run: RunPaths): Array<Message | FailedCommand> {
  const read = new Set(lines(run).flatMap((line) => ("read" in line ? [line.read] : [])));
  return lines(run).flatMap((line): Array<Message | FailedCommand> => {
    if ("seq" in line) return [{ ...line, read: read.has(line.seq) }];
    if ("failed" in line) return [{ from: line.from, to: line.to, command: line.failed, at: line.at }];
    return [];
  });
}

/** Adds a message to the thread and gives it. Only the worker appends, one call at a time, so seq is the count plus one. */
export function appendMessage(run: RunPaths, from: string, to: string, text: string, command?: CommandResult): Message {
  const seq = lines(run).filter((line) => "seq" in line).length + 1;
  const line = { seq, from, to, text, ...(command ? { command } : {}), at: new Date().toISOString() };
  append(run, line);
  return { ...line, read: false };
}

export function appendFailedCommand(run: RunPaths, from: string, to: string, command: CommandResult): void {
  append(run, { failed: command, from, to, at: new Date().toISOString() });
}

export function markRead(run: RunPaths, seqs: number[]): void {
  const read = new Set(readMessages(run).filter((m) => m.read).map((m) => m.seq));
  for (const seq of seqs) if (!read.has(seq)) append(run, { read: seq, at: new Date().toISOString() });
}

export function readMembers(run: RunPaths): Record<string, MemberState> {
  if (!existsSync(run.members)) return {};
  return JSON.parse(readFileSync(run.members, "utf8")) as Record<string, MemberState>;
}

export function updateMember(run: RunPaths, name: string, change: (state: MemberState) => void): MemberState {
  const members = readMembers(run);
  const state = members[name] ?? {};
  change(state);
  members[name] = state;
  writeJson(run.members, members);
  return state;
}

export function appendTranscript(run: RunPaths, member: string, entry: unknown): void {
  appendFileSync(join(run.transcripts, `${member}.jsonl`), `${JSON.stringify(entry)}\n`);
}
