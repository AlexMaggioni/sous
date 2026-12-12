// The folder of each entry (design 7.1): entry.json with its times, session, model, turns, usage
// and the exit it took, input.md with the message it received, transcript.jsonl with the session's
// history during the entry, scripts.jsonl with each script that ran for it, and message.md with its
// handoff message. The worker writes them under the run's lock, and the views read them.

import type { Harness } from "@sous-run/harnesses";
import type { TranscriptLine } from "@sous-run/sdk";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { PlanStep } from "./plan.js";
import { readJson, writeJson, type RunPaths } from "./store.js";

/** The tokens and cost a program reported, as the harness gives them. */
export type Usage = Awaited<ReturnType<Harness["run"]>>["usage"];

/** One line of the session's history, as the harness gives it. */
export type HistoryLine = Parameters<NonNullable<NonNullable<Parameters<Harness["run"]>[1]>["history"]>>[0];

/** An entry's entry.json. */
export interface EntryFile {
  kind: PlanStep["kind"];
  /** When the entry started and ended, as ISO times. */
  startedAt: string;
  endedAt?: string;
  /** The entry that handed off to this one. */
  from?: string;
  /** The program's session id. */
  session?: string;
  model?: string;
  /** How many turns the session took in this entry. */
  turns: number;
  /** The sum of what each turn reported. */
  usage?: Usage;
  /** The exit the entry took, and where it went. */
  exit?: string;
  to?: string;
}

/**
 * The folder of an entry path. Each part of the path names one level: `<step>.<n>` is
 * steps/<step>/<n>, `~<name>` is a helper's helpers/<name>, and any other part is a branch's
 * branches/<id>.
 */
export function entryDir(run: RunPaths, path: string): string {
  let dir = run.dir;
  for (const part of path.split("/")) {
    const entry = /^(.+)\.(\d+)$/.exec(part);
    if (entry) dir = join(dir, "steps", entry[1]!, entry[2]!);
    else if (part.startsWith("~")) dir = join(dir, "helpers", part.slice(1));
    else dir = join(dir, "branches", part);
  }
  return dir;
}

/** Makes the entry's folder and its entry.json. */
export function createEntry(run: RunPaths, path: string, file: EntryFile): void {
  const dir = entryDir(run, path);
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "entry.json"), file);
}

/** The entry's entry.json, or undefined before the entry started. */
export const readEntry = (run: RunPaths, path: string): EntryFile | undefined => readJson<EntryFile>(join(entryDir(run, path), "entry.json"));

/** Changes the entry's entry.json. Called under the run's lock. */
export function updateEntry(run: RunPaths, path: string, edit: (file: EntryFile) => void): void {
  const file = readEntry(run, path);
  if (!file) return;
  edit(file);
  writeJson(join(entryDir(run, path), "entry.json"), file);
}

/** Adds a turn's usage to the entry's sum. */
export function addUsage(file: EntryFile, usage: Usage | undefined): void {
  if (!usage) return;
  const sum = file.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  sum.input += usage.input;
  sum.output += usage.output;
  sum.cacheRead += usage.cacheRead;
  sum.cacheWrite += usage.cacheWrite;
  sum.total += usage.total;
  if (usage.costUsd !== undefined) sum.costUsd = (sum.costUsd ?? 0) + usage.costUsd;
  file.usage = sum;
}

/** Writes the message the entry received, note and prompt, to input.md. */
export const writeInput = (run: RunPaths, path: string, text: string): void => writeText(join(entryDir(run, path), "input.md"), text);

/** Adds a later message to the entry's input.md, after a blank line, as the overseer gets each question. */
export function appendInput(run: RunPaths, path: string, text: string): void {
  const file = join(entryDir(run, path), "input.md");
  writeText(file, existsSync(file) ? `${readFileSync(file, "utf8")}\n\n${text}` : text);
}

/** Writes the entry's handoff message to message.md. */
export const writeMessage = (run: RunPaths, path: string, text: string): void => writeText(join(entryDir(run, path), "message.md"), text);

/** The entry's handoff message, or undefined before it handed off. */
export function readMessage(run: RunPaths, path: string): string | undefined {
  try {
    return readFileSync(join(entryDir(run, path), "message.md"), "utf8");
  } catch {
    return undefined;
  }
}

/** A line of an entry's scripts.jsonl: one run of a script that passed or failed. */
export interface ScriptRun {
  phase: "handoff" | "step";
  /** The script's path and args, or its command line. */
  command: string;
  code: number;
  /** The last 200,000 characters of its output. */
  output: string;
  ms: number;
  /** When it ended, as an ISO time. */
  at: string;
  /** Set when the file in the working folder differs from the run's copy. */
  changed?: true;
}

/** Appends a run of a script to the entry's scripts.jsonl. */
export function appendScriptRun(run: RunPaths, path: string, line: ScriptRun): void {
  const dir = entryDir(run, path);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "scripts.jsonl"), `${JSON.stringify(line)}\n`);
}

/** Appends a line of the session's history, with the turn it came in, to the entry's transcript.jsonl. */
export function appendTranscript(run: RunPaths, path: string, turn: number, line: HistoryLine): void {
  const dir = entryDir(run, path);
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, "transcript.jsonl"), `${JSON.stringify({ turn, ...line })}\n`);
}

/**
 * The lines of the entry's transcript after the first `after`, without the turn each came in. A
 * last line still being written is left out. An entry with no transcript has none.
 */
export function readTranscript(run: RunPaths, path: string, after = 0): TranscriptLine[] {
  let text: string;
  try {
    text = readFileSync(join(entryDir(run, path), "transcript.jsonl"), "utf8");
  } catch {
    return [];
  }
  return text
    .split("\n")
    .slice(0, -1)
    .filter(Boolean)
    .slice(after)
    .map((text) => {
      const line = JSON.parse(text) as TranscriptLine & { turn?: number };
      delete line.turn;
      return line;
    });
}

function writeText(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
