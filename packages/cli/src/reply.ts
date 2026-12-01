// One reply shape for every command, and one error shape. With --json a reply prints as
// {...data, notes, next} and an error as {"error": {code, message, change, call}}, with `next` too
// when the error offers more than one call. In text a reply prints its lines, then its notes and
// next calls, and an error goes to stderr.

import { isAbsolute, relative, resolve, sep } from "node:path";
import { homePaths, homeWriteProblem, InputProblems, Refusal } from "@sous-run/engine";
import { Usage } from "./args.js";

/** A command the caller can run next, and what it does. */
export interface Next {
  call: string;
  does: string;
}

/** What a command answers: its data, its notes, its next calls, its exit code and its text form. */
export interface Reply<T extends object = Record<string, unknown>> {
  data: T;
  next: Next[];
  notes: string[];
  exit: number;
  /** The lines the text form prints before the notes and next calls. */
  text: string[];
}

/** The keys the JSON form adds, which data may not have. */
const OWN_KEYS = ["notes", "next", "error"];

/** A reply with this data. It throws when data has a key named notes, next or error. */
export function reply<T extends object>(data: T, rest: Partial<Omit<Reply<T>, "data">> = {}): Reply<T> {
  const clash = OWN_KEYS.find((key) => Object.hasOwn(data, key));
  if (clash) throw new Error(`a reply's data has no key named "${clash}"`);
  return { data, next: rest.next ?? [], notes: rest.notes ?? [], exit: rest.exit ?? 0, text: rest.text ?? [] };
}

/** Print a reply, as JSON or as text, and return its exit code. */
export function print(r: Reply<object>, json: boolean, write: (line: string) => void): number {
  if (json) {
    write(JSON.stringify({ ...r.data, notes: r.notes, next: r.next }, null, 2));
    return r.exit;
  }
  for (const line of r.text) write(printable(line));
  for (const note of r.notes) write(printable(`note: ${note}`));
  for (const next of r.next) write(printable(`next: ${next.call}  (${next.does})`));
  return r.exit;
}

/** The first `max` items, and a note naming the flag that shows the rest, when some are left out. */
export function cut<T>(items: T[], max: number, flag: string, what: string): { items: T[]; note?: string } {
  if (items.length <= max) return { items };
  return { items: items.slice(0, max), note: `${items.length - max} more ${what} not shown. Add ${flag} to see them.` };
}

interface ErrorBody {
  code: string;
  message: string;
  change: string;
  call: string | null;
  forPerson?: string;
  /** The calls an error offers, in the order to try them, when it offers more than one. */
  next?: Next[];
}

/** The change of a usage error that names none. */
const FIX_COMMAND = "Fix the command line. sous help lists the commands and their flags.";

/** The caller is a Codex session. The one place the cli reads CODEX_THREAD_ID, until who is calling
 *  comes with the context. */
// The raw variable, not piece 7's whoIsCalling: a Codex step of a run is still sandboxed, and whoIsCalling reports it as `through: run`.
export const underCodex = (env: NodeJS.ProcessEnv): boolean => Boolean(env.CODEX_THREAD_ID);

/** What to do when sous can't write to its home. The Codex sandbox lets a command write only in its
 *  project and the folders its config adds. */
export const homeAdvice = (home: string): string =>
  `Make ${home} writable for sous. Under Codex, add it to sandbox_workspace_write.writable_roots in the Codex config, or start Codex with --add-dir ${home}.`;

/** The codes of a write the system refused. */
const NOT_WRITABLE = ["EACCES", "EPERM", "EROFS"];
/** The calls that write. A refused read, such as scandir of a folder sous can't list, stays internal.
 *  open is both, so a refused open counts only when a write to the home fails too. */
const WRITES = ["open", "mkdir", "mkdtemp", "rename", "unlink", "rmdir", "rm", "write", "copyfile", "symlink", "link", "chmod", "utime", "ftruncate"];

/** The sous home, when error is a write the system refused under it. A refused open counts only
 *  when a probe file can't go in either, and without `probe` it never counts. */
function unwritableHome(error: unknown, probe: boolean): string | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code, path, syscall } = error as NodeJS.ErrnoException;
  if (!code || !NOT_WRITABLE.includes(code) || !syscall || !WRITES.includes(syscall) || typeof path !== "string") return undefined;
  const home = homePaths().home;
  const inside = relative(home, resolve(path));
  const outside = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
  if (outside) return undefined;
  if (syscall !== "open") return home;
  return probe && homeWriteProblem() !== undefined ? home : undefined;
}

/** Every character a terminal acts on or shows as nothing, and the line and paragraph separators. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/gu;

/** The text with each hidden character as its code, such as \n or \u{1b}, so a workflow file or a
 *  request cannot move the cursor, recolor or rewrite the lines a person reads before a yes. */
export const visible = (text: string): string =>
  text.replace(HIDDEN, (char) => (char === "\n" ? "\\n" : char === "\t" ? "\\t" : `\\u{${char.codePointAt(0)!.toString(16)}}`));

/** Text as sous prints it in a terminal: each hidden character as its code, as visible() gives it,
 *  except the line breaks and tabs. A run's log, a question or a message can hold text a workflow,
 *  an agent or another person wrote, and none of it may move the cursor, recolor or reorder the
 *  lines the person reads. */
export const printable = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.split("\t").map(visible).join("\t"))
    .join("\n");

/** The lines under an error's first line in text, as its JSON has them. */
const below = (body: ErrorBody): string[] => [
  `  change: ${body.change}`,
  ...(body.next ? body.next.map((next) => `  try: ${next.call}  (${next.does})`) : body.call ? [`  try: ${body.call}`] : []),
  ...(body.forPerson ? [`  for the person: ${body.forPerson}`] : []),
];

/** The error's body and exit code, and its first line in text. `probe` as in unwritableHome. */
function shapeOf(error: unknown, probe = true): { body: ErrorBody; exit: number; first: string } {
  if (error instanceof Refusal) {
    const body: ErrorBody = { code: error.code, message: error.message, change: error.change, call: error.call };
    if ((error.code === "started_by_people" || error.code === "trigger_for_people") && error.forPerson !== undefined) body.forPerson = error.forPerson;
    return { body, exit: error.missing ? 65 : 66, first: error.message };
  }
  if (error instanceof Usage) {
    const body: ErrorBody = { code: error.code, message: error.message, change: error.change ?? FIX_COMMAND, call: error.call };
    if (error.next.length > 1) body.next = error.next;
    return { body, exit: 64, first: `usage: ${error.message}` };
  }
  if (error instanceof InputProblems) {
    const body: ErrorBody = { code: "bad_argument", message: error.message, change: "Give the inputs the workflow needs.", call: `sous check ${error.workflow} --json` };
    return { body, exit: 64, first: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  const home = unwritableHome(error, probe);
  if (home) {
    const body: ErrorBody = { code: "home_not_writable", message: `sous can't write to its home, ${home}. ${message}`, change: homeAdvice(home), call: "sous doctor --json" };
    return { body, exit: 1, first: body.message };
  }
  const change = "The command is fine. sous itself failed. Read the message, fix the cause and run the same command again.";
  // A fault keeps today's one line in text.
  return { body: { code: "internal", message, change, call: null }, exit: 1, first: `sous: ${message}` };
}

/** The code an error prints with, such as started_by_people, or internal when sous itself failed. */
export function errorCode(error: unknown): string {
  return shapeOf(error).body.code;
}

/** Print an error, as JSON or as text, and return its exit code: 64 for a usage error, 65 for a
 *  missing thing, 66 for any other refusal, 1 when sous itself failed or can't write to its home. `adjust` changes the call,
 *  and the calls in the change, such as to keep the command's --project. `probe` false writes no
 *  probe file into the home to tell a refused open from a refused read, as a sandboxed step's sous. */
export function printError(error: unknown, json: boolean, write: (line: string) => void, adjust?: (call: string) => string, probe = true): number {
  const { body, exit, first } = shapeOf(error, probe);
  if (body.call && adjust) body.call = adjust(body.call);
  if (body.next && adjust) body.next = body.next.map((next) => ({ ...next, call: adjust(next.call) }));
  // The calls an agent runs in the change, those that end in --json, keep the --project too.
  if (adjust) body.change = body.change.replace(/\bsous (?:[^,;.]|\.(?=\w))*?--json\b/g, (call) => adjust(call));
  if (json) write(JSON.stringify({ error: body }, null, 2));
  // A message can name what an agent wrote, such as a meta key.
  else for (const line of body.code === "internal" ? [first] : [first, ...below(body)]) write(printable(line));
  return exit;
}
