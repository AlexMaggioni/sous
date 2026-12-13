// The folder of each entry (design 7.1): entry.json with its times, session, model, turns, usage
// and the exit it took, input.md with the message it received, transcript.jsonl with the session's
// history during the entry, scripts.jsonl with each script that ran for it, message.md with its
// handoff message, and out/ with the files it saved (7.2). The worker writes them under the run's
// lock, and the views read them.

import type { Harness } from "@sous-run/harnesses";
import type { TranscriptLine } from "@sous-run/sdk";
import { appendFileSync, closeSync, copyFileSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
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
  /**
   * For a workflow step's entry, the entry that ended its nested frame. For a parallel step's
   * entry, the entry that ended each branch's frame, in the order of the branches. Their files are
   * this entry's artifacts (7.3).
   */
  endedWith?: string[];
}

/** An entry path: parts of <step>.<n>, a branch id or ~<name>, joined by /. */
const ENTRY = /^(?:[A-Za-z0-9_-]+(?:\.\d+)?|~[A-Za-z0-9_-]+)(?:\/(?:[A-Za-z0-9_-]+(?:\.\d+)?|~[A-Za-z0-9_-]+))*$/;

/** Whether `path` has the shape of an entry path, so a call never takes .. or a shell word for one. */
export const isEntryPath = (path: string): boolean => ENTRY.test(path);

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
  /** For a script step that exited 0: a sentence per declared output that failed checks 6 and 7, which made it fail (7.4). */
  problems?: string[];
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

/** How much of a transcript a read takes at a time. */
const CHUNK = 64 * 1024;

/**
 * The lines of the entry's transcript after the first `after`, without the turn each came in. A
 * last line still being written is left out, and so is a line that does not parse, as the old
 * reader did. An entry with no transcript has none. It reads the file a chunk at a time and parses
 * only the lines it gives, so a call that follows a long transcript with a high `after` costs a
 * scan of the newlines and not a parse of the whole file. `after` counts the lines of the file, so
 * a line left out counts too.
 */
export function readTranscript(run: RunPaths, path: string, after = 0): TranscriptLine[] {
  let fd: number;
  try {
    fd = openSync(join(entryDir(run, path), "transcript.jsonl"), "r");
  } catch {
    return [];
  }
  const kept: Buffer[] = [];
  try {
    const chunk = Buffer.alloc(CHUNK);
    let skipped = 0;
    for (;;) {
      const read = readSync(fd, chunk, 0, CHUNK, null);
      if (read === 0) break;
      let from = 0;
      while (skipped < after) {
        const end = chunk.indexOf(10, from);
        if (end === -1 || end >= read) break;
        skipped++;
        from = end + 1;
      }
      if (skipped < after) continue;
      kept.push(Buffer.from(chunk.subarray(from, read)));
    }
  } finally {
    closeSync(fd);
  }
  return Buffer.concat(kept)
    .toString("utf8")
    .split("\n")
    .slice(0, -1)
    .flatMap((text) => {
      let line: TranscriptLine & { turn?: number };
      try {
        line = JSON.parse(text) as TranscriptLine & { turn?: number };
      } catch {
        // A line a crash cut short, with the next line written after it, is left out.
        return [];
      }
      delete line.turn;
      return [line];
    });
}

/**
 * Records the entries whose files are the artifacts of a workflow step's or a parallel step's
 * entry: the entry that ended the nested frame, or the entry that ended each branch's frame, in
 * the order of the branches (7.3). Called under the run's lock when the entry ends.
 */
export function recordEndedWith(run: RunPaths, path: string, entries: string[]): void {
  updateEntry(run, path, (file) => {
    file.endedWith = entries;
  });
}

/** True when `path` is a link to a file. */
function linksToFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * The regular files under `dir`, by their paths from it with `/` between the parts, sorted. Links
 * are left out. With `links`, a link to a file counts as that file, and a link to a folder is still
 * left out (decision 73).
 */
function filesUnder(dir: string, links = false, prefix = ""): string[] {
  let names: string[];
  try {
    names = readdirSync(join(dir, prefix));
  } catch {
    return [];
  }
  return names
    .flatMap((name) => {
      const path = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(join(dir, path));
      if (stat.isDirectory()) return filesUnder(dir, links, path);
      if (stat.isFile()) return [path];
      return links && stat.isSymbolicLink() && linksToFile(join(dir, path)) ? [path] : [];
    })
    .sort();
}

/**
 * Moves every file of an entry's output folder, `from`, into the entry's out/ folder in the run's
 * folder, subfolders kept, then removes `from` (7.2 and decision 77). A file the step did not
 * declare goes too. Of a link to a file, sous saves a copy of the file it points to, and a link to a
 * folder is left out (decision 73). A link may point to another file of the folder, so sous copies
 * every link before it moves any file. Each file's time becomes `at`, when the entry handed it over.
 * Gives the files' names. A script step that runs again replaces what its last run saved. Called
 * under the run's lock.
 */
export function saveOut(run: RunPaths, path: string, from: string, at: Date = new Date()): string[] {
  const out = join(entryDir(run, path), "out");
  rmSync(out, { recursive: true, force: true });
  const names = filesUnder(from, true);
  const links = names.filter((name) => lstatSync(join(from, name)).isSymbolicLink());
  for (const name of [...links, ...names.filter((name) => !links.includes(name))]) {
    const source = join(from, name);
    const target = join(out, name);
    mkdirSync(dirname(target), { recursive: true });
    if (links.includes(name)) copyFileSync(source, target);
    else {
      try {
        renameSync(source, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
        copyFileSync(source, target);
        unlinkSync(source);
      }
    }
    utimesSync(target, at, at);
  }
  rmSync(from, { recursive: true, force: true });
  return names;
}

/** A file an entry saved, in its out/ folder. */
export interface OutFile {
  /** The file's path from the out/ folder, such as plan.md or notes/risks.md. */
  file: string;
  /** Its absolute path. */
  path: string;
  bytes: number;
  /** When the entry handed it over, as an ISO time. */
  at: string;
}

/** The files of the entry's out/ folder, sorted by name. None when it saved none. */
export function outFiles(run: RunPaths, path: string): OutFile[] {
  const out = join(entryDir(run, path), "out");
  return filesUnder(out).map((file) => {
    const stat = lstatSync(join(out, file));
    return { file, path: join(out, file), bytes: stat.size, at: stat.mtime.toISOString() };
  });
}

/**
 * The contents of a file the entry saved, found by its name among outFiles, so a name never reaches
 * outside out/. With `limit`, only the file's first `limit` bytes.
 */
export function readOutFile(run: RunPaths, path: string, file: string, limit?: number): { path: string; data: Buffer } | undefined {
  const found = outFiles(run, path).find((one) => one.file === file);
  if (!found) return undefined;
  if (limit === undefined) return { path: found.path, data: readFileSync(found.path) };
  const fd = openSync(found.path, "r");
  try {
    const data = Buffer.alloc(limit);
    return { path: found.path, data: data.subarray(0, readSync(fd, data, 0, limit, 0)) };
  } finally {
    closeSync(fd);
  }
}

/** The names in a folder, or none when it does not exist. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/**
 * The paths of every entry whose folder is in the run's folder, of every frame: the root's, each
 * nested workflow's, each branch's and each helper's. A frame's entries come in the order of their
 * steps' names and numbers, each followed by the entries of the frames inside it.
 */
export function entryPaths(run: RunPaths): string[] {
  const frame = (dir: string, prefix: string): string[] =>
    namesIn(join(dir, "steps")).flatMap((step) =>
      namesIn(join(dir, "steps", step))
        .filter((n) => /^\d+$/.test(n))
        .sort((a, b) => Number(a) - Number(b))
        .flatMap((n) => {
          const path = `${prefix}${step}.${n}`;
          const at = join(dir, "steps", step, n);
          return [
            path,
            ...frame(at, `${path}/`),
            ...namesIn(join(at, "branches")).flatMap((id) => frame(join(at, "branches", id), `${path}/${id}/`)),
            ...namesIn(join(at, "helpers")).flatMap((name) => frame(join(at, "helpers", name), `${path}/~${name}/`)),
          ];
        }),
    );
  return frame(run.dir, "");
}

function writeText(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * The last lines of the entry's transcript, each with the turn it came in, from at most its last
 * `CHUNK` bytes: what an agent at work did last (now.ts). A line the read cut at its start, a last
 * line still being written and a line that does not parse are left out.
 */
export function transcriptTail(run: RunPaths, path: string): Array<TranscriptLine & { turn?: number }> {
  let fd: number;
  try {
    fd = openSync(join(entryDir(run, path), "transcript.jsonl"), "r");
  } catch {
    return [];
  }
  let text: string;
  let cut: boolean;
  try {
    const size = fstatSync(fd).size;
    const from = Math.max(0, size - CHUNK);
    const chunk = Buffer.alloc(size - from);
    const read = readSync(fd, chunk, 0, chunk.length, from);
    text = chunk.subarray(0, read).toString("utf8");
    cut = from > 0;
  } finally {
    closeSync(fd);
  }
  return text
    .split("\n")
    .slice(cut ? 1 : 0, -1)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as TranscriptLine & { turn?: number }];
      } catch {
        return [];
      }
    });
}
