// The connector runner's call layer, design 6.1. A call runs `node <entry> <verb>`, writes the
// request as JSON on stdin, and reads one JSON answer on stdout. Lanes keep one call at a time per
// key. Ticket 11b keys them by trigger and wires the calls into the triggers part.

import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { checkAnswer, type Answers, type Requests, type Verb } from "@sous-run/connector";

/** How long a call may take before sous kills it, in milliseconds. */
const CALL_LIMIT_MS = 60_000;

/** How long the doctor and the reports wait for a connector's describe, in milliseconds. */
export const DESCRIBE_LIMIT_MS = 10_000;

/** The names of the server's environment a connector gets, besides the trigger's secrets. */
const BASE_NAMES = ["PATH", "HOME", "TMPDIR", "LANG"] as const;

/**
 * The environment of a connector program: PATH, HOME, TMPDIR and LANG from the base, the ones it
 * has, and each of the trigger's named secrets. No other name of the base is kept.
 */
export function connectorEnv(base: Record<string, string | undefined>, secrets: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of BASE_NAMES) {
    const value = base[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...secrets };
}

export interface ConnectorCall<V extends Verb> {
  /** The absolute path of the connector's entry file. */
  entry: string;
  verb: V;
  request: Requests[V];
  /** The program's whole environment, as connectorEnv builds it. */
  env: Record<string, string>;
  /** The name the sentences give the connector. Defaults to the entry's path. */
  name?: string;
  /** Defaults to CALL_LIMIT_MS. */
  timeoutMs?: number;
  /** Values no failure's sentence may hold, such as the trigger's secrets. Each reads ***. */
  mask?: string[];
}

/**
 * Runs one call of a connector program and gives its checked answer. The rules:
 *
 * - The program runs as `process.execPath <entry> <verb>`, in its own process group, with exactly
 *   `env` as its environment. The request goes on stdin as JSON. A program that exits before it
 *   reads stdin, as describe may, makes the write fail with EPIPE. The call then answers from what
 *   the program wrote, and nothing throws past it.
 * - At the limit the call kills the program's whole process group, so every process it started in
 *   that group ends too, and fails with a sentence that names the connector, the verb and the
 *   limit. It does not wait for the pipes to close, since a detached descendant may hold them.
 * - Once the program exits, the call waits at most EXIT_GRACE_MS for its pipes to close, then
 *   answers from what it read. A detached descendant that holds stdout does not keep it waiting.
 * - Stdout past STDOUT_CAP bytes kills the group and fails with a sentence, so a huge stdout never
 *   reaches memory.
 * - Exit code 0: stdout must be one JSON value that passes checkAnswer for the verb. Stdout that is
 *   not one JSON value fails with a sentence, and a wrong answer fails with checkAnswer's problems.
 * - Another exit code: an `{ error }` answer fails with the connector's sentence. Without one, the
 *   call fails with the exit code and the last 2 KB of stderr, where each value of `mask` reads
 *   ***. The call masks before it cuts, so no part of a value the cut falls inside is kept.
 * - The program's stderr reaches no failure other than the last one.
 *
 * Every failure is an Error whose message is a sentence that names the connector and the verb, in
 * which each value of `mask` reads ***: the connector's own error, checkAnswer's problems and stderr.
 */
export async function callConnector<V extends Verb>(call: ConnectorCall<V>): Promise<Answers[V]> {
  try {
    return await callOnce(call);
  } catch (error) {
    throw new Error(masked((error as Error).message, call.mask ?? []));
  }
}

/** The text with each of the values replaced by ***, the longest first. */
export function masked(text: string, values: string[]): string {
  let out = text;
  for (const value of values.filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(value).join("***");
  return out;
}

/** One call, as callConnector describes it, before its failure's sentence is masked. */
async function callOnce<V extends Verb>(call: ConnectorCall<V>): Promise<Answers[V]> {
  const { verb } = call;
  const limit = call.timeoutMs ?? CALL_LIMIT_MS;
  const who = `The connector ${call.name ?? call.entry}`;
  const ran = await runProgram(call.entry, verb, JSON.stringify(call.request), call.env, limit, call.mask ?? []);
  if (ran.failed) throw new Error(`${who} could not start for its ${verb}: ${ran.failed}`);
  if (ran.timedOut) throw new Error(`${who} did not answer its ${verb} within ${duration(limit)}, so sous stopped it.`);
  if (ran.overflowed) throw new Error(`${who} wrote more than ${STDOUT_CAP / MB} MB on stdout for its ${verb}, so sous stopped it.`);
  const value = parseAnswer(ran.stdout);
  if (ran.code === 0) {
    if (!value.ok) throw new Error(`${who} answered its ${verb} with stdout that is not one JSON value.`);
    const problems = checkAnswer(verb, value.value);
    if (problems.length) throw new Error(`${who} gave a wrong answer to its ${verb}. ${problems.join(" ")}`);
    return value.value as Answers[V];
  }
  if (value.ok && isErrorAnswer(value.value)) throw new Error(`${who} failed its ${verb}: ${value.value.error}`);
  const ended = ran.code === null ? `was stopped by ${ran.signal}` : `exited with code ${ran.code}`;
  const tail = ran.stderr.trim();
  throw new Error(tail ? `${who} ${ended} on its ${verb}, with no error answer. Its stderr ends with: ${tail}` : `${who} ${ended} on its ${verb}, with no error answer and nothing on stderr.`);
}

/** How much of the end of stderr a failure keeps. */
const STDERR_TAIL = 2048;

/**
 * The last STDERR_TAIL characters of stderr, with each value of `mask` as ***. `read` is the end of
 * stderr the call kept, STDERR_TAIL characters plus the longest value, and `cut` tells whether
 * stderr was longer. Every value whose last character lies in the last STDERR_TAIL characters is
 * then whole in `read`. Only a value cut at the start of `read` is not, and it lies in the
 * characters before the last STDERR_TAIL + 1, which the tail leaves out.
 */
function maskedTail(read: string, cut: boolean, mask: string[]): string {
  const values = mask.filter(Boolean).sort((a, b) => b.length - a.length);
  const skip = cut && values.length ? values[0]!.length - 1 : 0;
  let text = "";
  for (let at = 0; at < read.length; ) {
    const value = values.find((one) => read.startsWith(one, at));
    if (at >= skip) text += value ? "***" : read[at];
    at += value ? value.length : 1;
  }
  return text.slice(-STDERR_TAIL);
}

const MB = 1024 * 1024;

/** How much stdout a call reads before it kills the program. */
const STDOUT_CAP = 8 * MB;

/** How long a call waits for the program's pipes to close once it has exited, in milliseconds. */
const EXIT_GRACE_MS = 250;

interface Ran {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  /** The last STDERR_TAIL characters of stderr, masked. */
  stderr: string;
  timedOut: boolean;
  /** Whether stdout passed STDOUT_CAP. */
  overflowed: boolean;
  /** Why the program could not start, when it could not. */
  failed?: string;
}

/**
 * Runs `node <entry> <verb>` in its own process group and writes the input on stdin. It settles
 * once the pipes close, EXIT_GRACE_MS after the program exits, at the limit, or when stdout passes
 * STDOUT_CAP, whichever comes first. The last two kill the whole group. Once the program exits,
 * the group is killed too, so no process it started in its group outlives the call.
 */
function runProgram(entry: string, verb: string, input: string, env: Record<string, string>, limit: number, mask: string[]): Promise<Ran> {
  const keep = STDERR_TAIL + Math.max(0, ...mask.map((value) => value.length));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, verb], { env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    const decoder = new StringDecoder("utf8");
    let stderr = "";
    let stderrCut = false;
    let timedOut = false;
    let overflowed = false;
    let failed: string | undefined;
    let ended: { code: number | null; signal: NodeJS.Signals | null } = { code: null, signal: null };
    let grace: NodeJS.Timeout | undefined;
    let exited = false;
    let settled = false;
    const killGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is gone already.
      }
    };
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      child.stdout.destroy();
      child.stderr.destroy();
      const text = overflowed ? "" : Buffer.concat(stdout).toString("utf8");
      const read = stderr + decoder.end();
      const stderrText = maskedTail(read.slice(-keep), stderrCut || read.length > keep, mask);
      resolve({ ...ended, stdout: text, stderr: stderrText, timedOut, overflowed, ...(failed ? { failed } : {}) });
    };
    const timer = setTimeout(() => {
      // A program that exited during its grace has answered, and is not late.
      timedOut = !exited;
      killGroup();
      settle();
    }, limit);
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > STDOUT_CAP) {
        overflowed = true;
        killGroup();
        settle();
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const read = stderr + decoder.write(chunk);
      if (read.length > keep) stderrCut = true;
      stderr = read.slice(-keep);
    });
    // A program that exits before it reads its stdin makes the write fail with EPIPE. The answer
    // then comes from what it wrote.
    child.stdin.on("error", () => {});
    child.on("error", (error) => {
      failed = error.message;
      settle();
    });
    child.on("exit", (code, signal) => {
      ended = { code, signal };
      exited = true;
      killGroup();
      grace = setTimeout(settle, EXIT_GRACE_MS);
    });
    child.on("close", (code, signal) => {
      ended = { code, signal };
      settle();
    });
    child.stdin.end(input);
  });
}

/** One JSON value from stdout, or not ok when stdout holds none. */
function parseAnswer(stdout: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(stdout) };
  } catch {
    return { ok: false };
  }
}

const isErrorAnswer = (value: unknown): value is { error: string } =>
  typeof value === "object" && value !== null && typeof (value as { error?: unknown }).error === "string";

/** A limit in milliseconds, in words. */
function duration(ms: number): string {
  const seconds = ms / 1000;
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
}

/**
 * One call at a time per key. `run(key, fn)` starts fn only once the key's call before it has
 * settled, whatever its result, and gives fn's result. Calls on different keys run together.
 */
export class Lanes {
  /** Per key, a promise that settles, never rejecting, once the key's last call settles. */
  readonly #tails = new Map<string, Promise<void>>();

  /** Whether a call on the key has started or waits to start and has not settled. */
  busy(key: string): boolean {
    return this.#tails.has(key);
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const before = this.#tails.get(key) ?? Promise.resolve();
    const result = before.then(() => fn());
    const tail = result.then(
      () => {},
      () => {},
    );
    this.#tails.set(key, tail);
    void tail.then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    });
    return result;
  }
}
