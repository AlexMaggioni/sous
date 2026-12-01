// The requests folder, SOUS_HOME/requests. A sandboxed step's shell cannot write sous's state, so
// a sous command that writes hands the write to the worker of its run: it writes a request file
// there and waits for the answer file next to it. The worker checks that the request comes from a
// session it opened, runs the same sous it runs from with the request's words, and answers with
// the command's output and exit code.
//
// The files, by the root run id of the caller's token and a request id of letters, digits, "-"
// and "_":
//   <run id>.<request id>.json         the request, written under another name and renamed, mode 0600
//   <run id>.<request id>.answer.json  the answer, written under another name and renamed, mode 0600
// Every other name that starts with "<run id>." is a temporary or a taken file of that run.
//
// A request holds { argv, cwd, stdin?, markers?, hash, mac }: the command's words, its folder,
// the text on its stdin when the command reads stdin, the caller markers CLAUDECODE and
// CODEX_THREAD_ID, the SHA-256 of the token in hex, and requestMac. It never holds the token,
// since every step can read the folder. An answer holds { stdout, stderr, exit, mac }, with
// answerMac. Both macs are HMAC-SHA-256 keyed by the token, in hex:
//   requestMac  over JSON.stringify([id, argv, cwd, stdin ?? null, CLAUDECODE ?? null, CODEX_THREAD_ID ?? null])
//   answerMac   over JSON.stringify([id, stdout, stderr, exit])
// with id the request id of the file's name, so a request or an answer moved to another id fails.

import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { rootRunId } from "../resume-identity.js";
import type { HomePaths } from "./home.js";
import { isRunId } from "./records.js";
import type { RefusalCode } from "./refusal.js";
import { requestFiles } from "./store.js";

/** The words the cli takes as a command: each of its commands and their other names. The worker
 *  runs a request only when its first word is one of these. The cli's tests keep it the cli's. */
export const CLI_VERBS: readonly string[] = [
  "run wait status list show step log inbox answer approve send-back pause resume stop tell join rerun",
  "workflows agents check schedule daemon trigger item gc discard prune account doctor guide skill hook serve version update",
  "ls logs questions schedules accounts triggers items",
].flatMap((words) => words.split(" "));

/** The markers that say which program called. Only these two travel. */
export interface CallerMarkers {
  CLAUDECODE?: string;
  CODEX_THREAD_ID?: string;
}

/** What a request asks the worker to run. */
export interface RequestBody {
  argv: string[];
  cwd: string;
  /** The text on the command's stdin, when it reads stdin. */
  stdin?: string;
  markers?: CallerMarkers;
}

/** What a sous command printed and its exit code. */
export interface CliResult {
  stdout: string;
  stderr: string;
  exit: number;
}

/** Runs one sous command: its words, its folder, the text on its stdin and its environment. */
export type RunCli = (call: { argv: string[]; cwd: string; stdin?: string; env: Record<string, string | undefined> }) => Promise<CliResult>;

export interface ServeOptions {
  /** The token of each session the worker opened, by the SHA-256 of the token in hex. Read at
   *  each request, so a token opened or closed since counts as it is now. */
  tokens: { get(hash: string): string | undefined };
  /** True once the run stops. A `sous run` then starts no child run. */
  isStopping: () => boolean;
  runCli: RunCli;
  /** The worker's own environment, which each command runs with. */
  env: Record<string, string | undefined>;
  /** How often to look in the folder besides watching it, in ms. Default 200. */
  pollMs?: number;
}

/**
 * Serve run `runId`'s requests until close(). It watches the folder and looks in it every
 * `pollMs` too, since a watch can miss a change. It takes each `<runId>.<id>.json` by renaming
 * it, so it takes each once, and remembers the ids it took: a file with an id it took before runs
 * nothing and gets no answer. close() stops looking and waits for the requests in flight. It
 * never closes the watch, which then no longer keeps the process alive.
 *
 * Then, in order:
 * - A request whose hash names no token in `tokens`, that does not parse, or whose mac is not
 *   requestMac by that token runs nothing, and its answer is a refusal with exit 66 and code
 *   `outside_grant`.
 * - A request whose argv[0] is `run` while `isStopping()` runs nothing, and its answer is a
 *   refusal with exit 66 and code `run_stopping`.
 * - Otherwise runCli runs the request's argv in its cwd with its stdin, in `env` with
 *   SOUS_SESSION_TOKEN set to the token, CLAUDECODE and CODEX_THREAD_ID as the request's markers
 *   give them (and gone when it gives none), and no SOUS_RUN_ID or SOUS_SANDBOXED. The answer
 *   holds what it printed and its exit code. A runCli that throws answers exit 1 with the error
 *   on stderr.
 *
 * A refusal prints as the cli prints one: with `--json` among the words before any `--`,
 * `{"error": {code, message, change, call}}` on stdout, and otherwise its message and a
 * "  change:" line on stderr. The answer's mac is answerMac by the request's token, and empty
 * when the request names no token the worker opened.
 */
export function serveRequests(paths: HomePaths, runId: string, options: ServeOptions): { close(): Promise<void>; busy(): boolean; settled(): Promise<void> } {
  const taken = new Set<string>();
  const inFlight = new Set<Promise<void>>();
  const turn = turns(MAX_COMMANDS);
  let closed = false;
  // Checked when the command's turn comes, so one that waited while the run began to stop starts
  // no run.
  const command = (token: string, body: CheckedBody): Promise<CliResult> => {
    if (STARTS_RUN.has(body.argv[0]!) && options.isStopping()) return Promise.resolve(refusal(body.argv, "run_stopping", `Run ${runId} is stopping, so it starts no run.`, RUN_STOPPING_CHANGE));
    const call = { argv: body.argv, cwd: body.cwd, ...(body.stdin === undefined ? {} : { stdin: body.stdin }), env: commandEnv(options.env, token, body.markers) };
    return options.runCli(call).catch((error: unknown) => ({ stdout: "", stderr: `${error instanceof Error ? error.message : String(error)}\n`, exit: 1 }));
  };
  const answer = async (id: string, request: unknown) => {
    const body = bodyOf(request);
    const token = body ? options.tokens.get(body.hash) : undefined;
    let result: CliResult;
    if (!token || !body || !sameMac(body.mac, requestMac(token, id, body))) result = refusal(body?.argv ?? [], "outside_grant", OUTSIDE_GRANT, OUTSIDE_GRANT_CHANGE);
    else if (!isCommand(body.argv[0])) result = refusal(body.argv, "outside_grant", `"${body.argv[0] ?? ""}" is not a sous command, so sous ran nothing.`, NOT_A_COMMAND_CHANGE);
    else result = await turn(() => command(token, body));
    writeOwnFile(answerFile(paths, runId, id), JSON.stringify({ ...result, mac: token ? answerMac(token, id, result) : "" }));
  };
  const take = (id: string) => {
    const file = requestFile(paths, runId, id);
    const held = `${file}.taken`;
    try {
      // Of two looks at once, one rename wins, so each file is taken once.
      renameSync(file, held);
    } catch {
      return;
    }
    const text = readOwnFile(held);
    removeFile(held);
    // A file with an id taken before is a replay: it runs nothing, and the first answer stays.
    if (taken.has(id)) return;
    taken.add(id);
    const done: Promise<void> = answer(id, text === undefined ? undefined : parsed(text))
      .catch(() => {})
      .finally(() => inFlight.delete(done));
    inFlight.add(done);
  };
  const look = () => {
    if (closed) return;
    for (const id of pendingIds(paths, runId)) take(id);
  };
  let watcher: FSWatcher | undefined;
  try {
    watcher = watch(paths.requests, look);
    watcher.on("error", () => {});
  } catch {
    // The poll still finds each request.
  }
  const poll = setInterval(look, options.pollMs ?? 200);
  look();
  const settled = async () => {
    const deadline = Date.now() + SETTLE_MS;
    while (inFlight.size && Date.now() < deadline) await within(Promise.all([...inFlight]), deadline - Date.now());
  };
  return {
    busy: () => inFlight.size > 0,
    settled,
    close() {
      closed = true;
      clearInterval(poll);
      // Closing an FSEvents watch blocks the thread for seconds on a busy Mac, and the worker
      // closes this before it clears its pid. The watch goes when the process exits.
      watcher?.unref();
      return settled();
    },
  };
}

/** How many commands one worker runs at once. The rest wait their turn, in the order taken. */
const MAX_COMMANDS = 4;

/** How long close() and settled() wait for the requests in flight, in ms. */
const SETTLE_MS = 30_000;

/** The commands that start a run, which a run that stops starts none of. */
const STARTS_RUN = new Set(["run", "rerun", "resume"]);

/** True when `word` is one of the cli's commands. A word that starts with "_", such as the
 *  worker's own `_worker`, never is. */
const isCommand = (word: string | undefined): word is string => word !== undefined && !word.startsWith("_") && CLI_VERBS.includes(word);

/** A runner of work, `width` at once, the rest in the order they came. */
function turns(width: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (work) => {
    if (running < width) running++;
    // An ending work hands its place straight to the next, so `running` stays.
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

/** Resolves when `promise` settles, or after `ms`, whichever comes first. */
function within(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    timer.unref();
    void promise.then(
      () => (clearTimeout(timer), done()),
      () => (clearTimeout(timer), done()),
    );
  });
}

/** Remove run `runId`'s requests, answers and the files in between, as a worker that starts does. */
export function clearRequests(paths: HomePaths, runId: string): void {
  for (const file of requestFiles(paths, runId)) removeFile(file);
}

/**
 * The RunCli of a sous built at `entry`, its cli.js: node, with `execArgv`, runs it with the words
 * as a process of its own, gets the stdin text and an ended stdin, and gives what it printed.
 */
export function cliProcess(entry: string, execArgv: string[] = []): RunCli {
  return ({ argv, cwd, stdin, env }) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [...execArgv, entry, ...argv], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      // A command that ends before it reads its stdin closes the pipe, which is no failure.
      child.stdin.on("error", () => {});
      child.stdin.end(stdin ?? "");
      child.on("error", (error) => resolve({ stdout, stderr: `${stderr}${error.message}\n`, exit: 1 }));
      child.on("close", (code, signal) => resolve({ stdout, stderr, exit: code ?? (signal ? 128 : 1) }));
    });
}

// ── The files and their signatures ───────────────────────────────────────────────────────────────

/** The request file of `id` for run `runId`. */
const requestFile = (paths: HomePaths, runId: string, id: string) => join(paths.requests, `${runId}.${id}.json`);

/** The answer file of `id` for run `runId`. */
const answerFile = (paths: HomePaths, runId: string, id: string) => join(paths.requests, `${runId}.${id}.answer.json`);

const REQUEST_ID = /^[A-Za-z0-9_-]+$/;

/** The ids of run `runId`'s requests that wait in the folder. */
function pendingIds(paths: HomePaths, runId: string): string[] {
  const prefix = `${runId}.`;
  let names: string[];
  try {
    names = readdirSync(paths.requests);
  } catch {
    return [];
  }
  return names
    .filter((name) => name.startsWith(prefix) && name.endsWith(".json") && !name.endsWith(".answer.json"))
    .map((name) => name.slice(prefix.length, -".json".length))
    .filter((id) => REQUEST_ID.test(id));
}

/** The most a request may hold, in bytes. */
const MAX_REQUEST = 1024 * 1024;

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * The text of `file`, or undefined unless it is a regular file of the person who runs sous, of at
 * most MAX_REQUEST bytes. It never follows a link, and a fifo or a device gives undefined at once
 * instead of waiting for a writer.
 */
function readOwnFile(file: string): string | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    const uid = process.getuid?.();
    if (!stat.isFile() || (uid !== undefined && stat.uid !== uid) || stat.size > MAX_REQUEST) return undefined;
    // Read one byte past the cap, so a file that grew since fstat is caught too.
    const buffer = Buffer.alloc(MAX_REQUEST + 1);
    let length = 0;
    for (let read = -1; read !== 0 && length < buffer.length; length += read) read = readSync(fd, buffer, length, buffer.length - length, null);
    return length > MAX_REQUEST ? undefined : buffer.toString("utf8", 0, length);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/**
 * Write `text` to `file`, readable by the person alone: into a new file of a random name next to
 * it, made with O_EXCL and O_NOFOLLOW so no planted link is followed, then renamed, which replaces
 * a link at `file` itself instead of writing through it.
 */
function writeOwnFile(file: string, text: string): void {
  const temp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  const fd = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temp, file);
  } catch (error) {
    removeFile(temp);
    throw error;
  }
}

/** The JSON value of `text`, or undefined when it does not parse. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** True when there is an entry at `file`, of any kind, a link counted as itself. */
function present(file: string): boolean {
  try {
    lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

function removeFile(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // already gone
  }
}

const hmac = (token: string, parts: unknown[]) => createHmac("sha256", token).update(JSON.stringify(parts)).digest("hex");

/** requestMac, as the header gives it. */
const requestMac = (token: string, id: string, body: RequestBody) =>
  hmac(token, [id, body.argv, body.cwd, body.stdin ?? null, body.markers?.CLAUDECODE ?? null, body.markers?.CODEX_THREAD_ID ?? null]);

/** answerMac, as the header gives it. */
const answerMac = (token: string, id: string, result: CliResult) => hmac(token, [id, result.stdout, result.stderr, result.exit]);

/** True when `mac` is `expected`, compared in constant time. */
function sameMac(mac: string, expected: string): boolean {
  // Lengths in bytes, since timingSafeEqual throws on two of different lengths.
  const given = Buffer.from(mac);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const MARKERS = ["CLAUDECODE", "CODEX_THREAD_ID"] as const;

/** A request file's fields, or undefined when one has the wrong form. Only the two markers stay. */
type CheckedBody = RequestBody & { markers: CallerMarkers; hash: string; mac: string };

function bodyOf(value: unknown): CheckedBody | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { argv, cwd, stdin, markers, hash, mac } = value as Record<string, unknown>;
  const words = Array.isArray(argv) && argv.every((word) => typeof word === "string");
  if (!words || typeof cwd !== "string" || typeof hash !== "string" || typeof mac !== "string") return undefined;
  if (stdin !== undefined && typeof stdin !== "string") return undefined;
  const given = typeof markers === "object" && markers !== null ? (markers as Record<string, unknown>) : {};
  const kept: CallerMarkers = {};
  for (const name of MARKERS) if (typeof given[name] === "string") kept[name] = given[name];
  return { argv: argv as string[], cwd, ...(stdin === undefined ? {} : { stdin }), markers: kept, hash, mac };
}

/** The worker's environment for a request's command: its token and the caller's markers, and no
 *  run id or sandbox marker, so the command runs as the step's own and writes directly. */
function commandEnv(env: ServeOptions["env"], token: string, markers: CallerMarkers): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(env)) if (value !== undefined && !DROPPED.has(name)) out[name] = value;
  return { ...out, SOUS_SESSION_TOKEN: token, ...markers };
}

const DROPPED = new Set(["SOUS_SESSION_TOKEN", "SOUS_RUN_ID", "SOUS_SANDBOXED", ...MARKERS]);

const OUTSIDE_GRANT = "The request names no session of this run that runs now, or its signature does not hold, so sous ran nothing.";
const OUTSIDE_GRANT_CHANGE = "Run sous from the shell of a step that runs now, or ask the person to run the command.";
const RUN_STOPPING_CHANGE = "Ask the person to start the run once this run has stopped.";
const NOT_A_COMMAND_CHANGE = "Give one of the commands sous help lists.";

/** A refusal as the cli prints one: JSON on stdout with --json before any "--", else its message
 *  and its change on stderr. It exits 66. */
function refusal(argv: string[], code: RefusalCode, message: string, change: string): CliResult {
  const flags = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv;
  if (flags.includes("--json")) return { stdout: `${JSON.stringify({ error: { code, message, change, call: null } }, null, 2)}\n`, stderr: "", exit: 66 };
  return { stdout: "", stderr: `${message}\n  change: ${change}\n`, exit: 66 };
}

// ── The cli's side ───────────────────────────────────────────────────────────────────────────────
// A sandboxed step's sous writes a request and reads its answer with these.

/** A request the cli wrote: its run, its id and its words. */
interface SentRequest {
  runId: string;
  id: string;
  argv: string[];
}

/** The run whose worker serves the requests of `token`: the root run of the token's run id. Throws
 *  when the token has no run id before its first dot. */
export function requestRun(token: string): string {
  const runId = rootRunId(token.slice(0, token.indexOf(".")));
  if (!token.includes(".") || !isRunId(runId)) throw new Error("SOUS_SESSION_TOKEN holds no run id");
  return runId;
}

/**
 * Write a request for `body`, signed with `token`, under another name and renamed, readable by the
 * person alone, for the worker of requestRun(token).
 */
export function writeRequest(paths: HomePaths, token: string, body: RequestBody): SentRequest {
  const runId = requestRun(token);
  const id = randomBytes(12).toString("hex");
  const markers: CallerMarkers = {};
  for (const name of MARKERS) if (body.markers?.[name] !== undefined) markers[name] = body.markers[name];
  const signed: RequestBody = { argv: body.argv, cwd: body.cwd, ...(body.stdin === undefined ? {} : { stdin: body.stdin }), markers };
  const hash = createHash("sha256").update(token).digest("hex");
  writeOwnFile(requestFile(paths, runId, id), JSON.stringify({ ...signed, hash, mac: requestMac(token, id, signed) }));
  return { runId, id, argv: body.argv };
}

/** True while the request waits for a worker to take it: no worker took it and nothing removed it. */
export function requestWaiting(paths: HomePaths, sent: SentRequest): boolean {
  return present(requestFile(paths, sent.runId, sent.id));
}

/** Remove a request that no worker took, so a worker that starts later does not run it. True when
 *  it removed the request, and false when the worker took it first or something else removed it. */
export function dropRequest(paths: HomePaths, sent: SentRequest): boolean {
  try {
    unlinkSync(requestFile(paths, sent.runId, sent.id));
    return true;
  } catch {
    return false;
  }
}

/**
 * The answer to a request, removed once read, or undefined while there is none. An answer whose mac
 * is not answerMac by `token` is "forged", and the cli takes it for a refusal.
 */
export function readAnswer(paths: HomePaths, token: string, sent: SentRequest): CliResult | "forged" | undefined {
  const file = answerFile(paths, sent.runId, sent.id);
  if (!present(file)) return undefined;
  // Another step could plant a fifo or a link at the name: it reads as no answer of the worker's.
  const text = readOwnFile(file);
  removeFile(file);
  const answer = (text === undefined ? undefined : parsed(text)) as (Partial<CliResult> & { mac?: unknown }) | undefined;
  const result = { stdout: String(answer?.stdout ?? ""), stderr: String(answer?.stderr ?? ""), exit: Number(answer?.exit) };
  const holds = typeof answer?.mac === "string" && Number.isInteger(result.exit) && sameMac(answer.mac, answerMac(token, sent.id, result));
  return holds ? result : "forged";
}
