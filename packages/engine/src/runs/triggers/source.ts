// A source: a script that reads one kind of outside thing. sous finds it by name, runs it as a
// code step of kind "file" with the request on stdin and secrets.env in its environment, and reads
// its answer from $SOUS_RESULT. A non-zero exit, no answer within the time limit, or an answer of
// the wrong shape is a failed call, and a failed call changes nothing.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runCodeStep } from "../../code-steps.js";
import { loadSecrets, type HomePaths } from "../home.js";

/** A source's file, and whether sous ships it. */
export interface SourceFile {
  name: string;
  file: string;
  builtin: boolean;
}

const EXTENSIONS = [".mjs", ".js", ".py", ".sh"];

/** The folders sous looks in for a source, in order: the project's, the home's, then its own. */
function sourceFolders(paths: HomePaths, projectDir: string, shipped?: string): Array<{ dir: string; builtin: boolean }> {
  return [
    { dir: join(projectDir, ".sous", "sources"), builtin: false },
    { dir: join(paths.home, "sources"), builtin: false },
    ...(shipped ? [{ dir: shipped, builtin: true }] : []),
  ];
}

/** The file of the source `name`: <name>.mjs, .js, .py or .sh in the first folder that has one. */
export function findSource(paths: HomePaths, projectDir: string, name: string, shipped?: string): SourceFile | undefined {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) return undefined;
  for (const { dir, builtin } of sourceFolders(paths, projectDir, shipped)) {
    for (const extension of EXTENSIONS) {
      const file = join(dir, `${name}${extension}`);
      if (existsSync(file)) return { name, file, builtin };
    }
  }
  return undefined;
}

/** The sha256 of a source's text, which `sous trigger on` pins for a source sous does not ship. */
export function sourceHash(file: string): string | undefined {
  try {
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  } catch {
    return undefined;
  }
}

/** A failed call to a source. waitMs is how long the source asked sous to wait before the next call. */
export class SourceError extends Error {
  constructor(
    message: string,
    readonly waitMs?: number,
  ) {
    super(message);
  }
}

/** The most bytes one answer of a source may hold, so a runaway answer fails the call instead of
 *  the service's memory. */
const MAX_ANSWER_BYTES = 64 * 1024 * 1024;

/** The deepest an answer may nest. sous writes the cursor and the events back as JSON, and a far
 *  deeper value would overflow the stack there, outside the source's call, on every round. */
const MAX_DEPTH = 64;

/** Whether a parsed value nests deeper than `max` lists and objects. It walks without recursion. */
function nestsDeeper(value: unknown, max: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [next, depth] = stack.pop()!;
    if (!next || typeof next !== "object") continue;
    if (depth >= max) return true;
    for (const child of Object.values(next)) stack.push([child, depth + 1]);
  }
  return false;
}

/** The longest wait a source's failed call may ask for. */
const MAX_WAIT_MS = 3600_000;

/** What a source says of itself. */
export interface Describe {
  kinds: string[];
  starts: string[];
  /** Each watch setting it takes, with what it means. */
  watch: Record<string, string>;
}

export interface PollAnswer {
  cursor: unknown;
  events: unknown[];
  more: boolean;
  next?: number;
  gap?: string;
}

export interface GetAnswer {
  /** The item's event. A source may leave it out when the item is gone, with matches false. */
  event?: unknown;
  matches: boolean;
  why?: string;
}

export interface CallOptions {
  projectDir: string;
  /** Give the source the secrets of secrets.env. Only a source the person trusts gets them: one
   *  sous ships, one the person calls, or one whose text the person pinned at a turn-on. Default
   *  false. */
  secrets?: boolean;
  /** Default 30 seconds. */
  timeoutMs?: number;
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string");
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The names a source gets from the environment of whoever calls it. Anything else, such as
 *  NODE_OPTIONS or SOUS_GITHUB_API_URL, comes from secrets.env alone, so a caller cannot load its
 *  own code into a source or send the person's token to another server. */
const PLAIN_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "TZ"];

const plainEnv = (): Record<string, string> =>
  Object.fromEntries(PLAIN_ENV.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]!]])));

/** Run the source with one request and give its answer. Throws SourceError on a failed call. */
async function callSource(paths: HomePaths, source: SourceFile, request: Record<string, unknown>, options: CallOptions): Promise<unknown> {
  let result;
  try {
    result = await runCodeStep(
      { kind: "file", file: source.file, input: { protocol: 1, ...request } },
      { cwd: options.projectDir, base: plainEnv(), env: options.secrets ? loadSecrets(paths) : {}, timeoutMs: options.timeoutMs ?? 30_000, maxResultBytes: MAX_ANSWER_BYTES },
    );
  } catch (error) {
    throw new SourceError(`the source ${source.name} failed: ${(error as Error).message}`);
  }
  if (result.result === undefined) throw new SourceError(`the source ${source.name} wrote no answer to $SOUS_RESULT`);
  // A failure answer: the call failed, and the source may ask sous to wait some seconds before the next.
  const answer = result.result;
  if (nestsDeeper(answer, MAX_DEPTH)) throw new SourceError(`the source ${source.name} gave an answer that nests deeper than ${MAX_DEPTH} levels`);
  if (object(answer) && typeof answer.error === "string") {
    const wait = typeof answer.wait === "number" && Number.isFinite(answer.wait) && answer.wait > 0 ? Math.min(answer.wait * 1000, MAX_WAIT_MS) : undefined;
    throw new SourceError(`the source ${source.name} failed: ${answer.error.slice(0, 2000)}`, wait);
  }
  return answer;
}

export async function describeSource(paths: HomePaths, source: SourceFile, options: CallOptions): Promise<Describe> {
  const answer = await callSource(paths, source, { verb: "describe" }, options);
  if (!object(answer) || !strings(answer.kinds) || !strings(answer.starts) || (answer.watch !== undefined && !object(answer.watch))) {
    throw new SourceError(`the source ${source.name} answered describe without kinds, starts and watch`);
  }
  const watch = Object.fromEntries(Object.entries(answer.watch ?? {}).map(([name, what]) => [name, String(what)]));
  return { kinds: answer.kinds, starts: answer.starts, watch };
}

export async function pollSource(paths: HomePaths, source: SourceFile, watch: Record<string, unknown>, cursor: unknown, options: CallOptions): Promise<PollAnswer> {
  const answer = await callSource(paths, source, { verb: "poll", watch, cursor: cursor ?? null }, options);
  // A null cursor would make the next poll a first poll, whose events are the items that matched
  // before turn-on. sous refuses it here, so no wrong source starts those. A cursor of false, 0
  // or "" is refused too, since a source that tests `if (!cursor)` takes it for null.
  if (!object(answer) || !answer.cursor || !Array.isArray(answer.events)) {
    throw new SourceError(`the source ${source.name} answered poll without a cursor and a list of events`);
  }
  if (answer.gap !== undefined && typeof answer.gap !== "string") throw new SourceError(`the source ${source.name} answered a gap that is not text`);
  return {
    cursor: answer.cursor,
    events: answer.events,
    more: answer.more === true,
    ...(typeof answer.next === "number" ? { next: answer.next } : {}),
    ...(typeof answer.gap === "string" && answer.gap ? { gap: answer.gap } : {}),
  };
}

/** The event of one item, by its key or its URL, and whether it meets every condition now. */
export async function getFromSource(paths: HomePaths, source: SourceFile, watch: Record<string, unknown>, item: { key?: string; url?: string }, options: CallOptions): Promise<GetAnswer> {
  const answer = await callSource(paths, source, { verb: "get", watch, ...item }, options);
  // An item that is gone has no event, so only an answer that says it does not match may leave it
  // out. An event of null counts as none.
  const event = object(answer) && answer.event !== null ? answer.event : undefined;
  if (!object(answer) || typeof answer.matches !== "boolean" || (!object(event) && (answer.matches || event !== undefined))) {
    throw new SourceError(`the source ${source.name} answered get without an event and matches`);
  }
  return { ...(event !== undefined ? { event } : {}), matches: answer.matches, ...(typeof answer.why === "string" ? { why: answer.why } : {}) };
}
