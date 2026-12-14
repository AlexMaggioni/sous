// Starts a connector program once, by the process rules of design 6.1: `node <entry> <verb>`,
// the request as JSON on stdin, one JSON answer on stdout, a time limit and a cap on stdout that
// stop the program's process group. The triggers runner and the kit both call runConnector, and
// each turns what it answers into its own sentences.

import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { checkAnswer } from "./protocol.js";
import type { Verb } from "./protocol.js";

/** How long a call may take before the program is stopped, by default: 60 seconds. */
const CALL_LIMIT_MS = 60_000;

/** The most a call reads of the program's stdout: 8 MB. */
const STDOUT_CAP = 8 * 1024 * 1024;

/** How many characters of the end of stderr a call keeps, by default. */
const STDERR_CHARS = 2048;

/** The names of the caller's environment a connector program gets, besides the secrets. */
const PASSED_ON = ["PATH", "HOME", "TMPDIR", "LANG"] as const;

/**
 * The environment of a connector program, design 6.1: PATH, HOME, TMPDIR and LANG from the base,
 * the ones it has, and each secret. No other name of the base is kept.
 */
export function connectorEnv(base: Record<string, string | undefined>, secrets: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSED_ON) {
    const value = base[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...secrets };
}

/** One call of a connector program. */
export interface ProgramCall {
  /** The path of the program's entry file. */
  entry: string;
  verb: Verb;
  /** The request, written on stdin as JSON. */
  request: unknown;
  /** The program's whole environment, as connectorEnv builds it. */
  env: Record<string, string>;
  /** The folder the program runs in. Left out, the caller's own. */
  cwd?: string;
  /** Left out, CALL_LIMIT_MS. */
  timeoutMs?: number;
  /** How many characters of the end of stderr to keep. Left out, STDERR_CHARS. */
  stderrChars?: number;
}

/** The end of what the program wrote on stderr. */
export interface StderrTail {
  /** The last characters of stderr, as many as the call keeps. Not trimmed. */
  text: string;
  /** Whether stderr was longer than text. */
  cut: boolean;
}

/** How the program ended: its exit code, or the signal that stopped it. */
export interface Ending {
  code: number | null;
  signal: NodeJS.Signals | null;
}

/** What one call of a connector program gave. */
export type ProgramRun =
  /** Exit code 0 and one JSON value that passes checkAnswer for the verb. */
  | { outcome: "answer"; answer: unknown }
  /** The program could not start. */
  | { outcome: "no-start"; why: string }
  /** The program had not exited at the time limit. */
  | { outcome: "time"; limitMs: number }
  /** The program wrote more than the cap on stdout. */
  | { outcome: "cap"; capBytes: number }
  /** The program did not exit with 0, and wrote an { error } answer whose error is text. */
  | ({ outcome: "error"; error: string } & Ending)
  /** The program did not exit with 0, and wrote no { error } answer. */
  | ({ outcome: "exit"; stdout: string; stderr: StderrTail } & Ending)
  /** Exit code 0, and stdout is not one JSON value. Empty stdout is one of these. */
  | { outcome: "not-json"; stdout: string; stderr: StderrTail }
  /** Exit code 0, and the JSON answer fails checkAnswer for the verb. */
  | { outcome: "wrong"; answer: unknown; problems: string[] };

/**
 * Runs one call of a connector program and answers what happened. It never throws. The rules:
 *
 * - The program runs as `process.execPath <entry> <verb>`, detached in its own process group,
 *   with exactly `env` as its environment, in `cwd` when given. The request goes on stdin as JSON,
 *   with a newline after it.
 * - A program that exits before it reads its request makes the write fail with EPIPE. The call
 *   ignores that error and answers from what the program wrote and how it ended.
 * - The call settles once the pipes close, EXIT_GRACE_MS after the program exits, at the time
 *   limit, or when stdout passes the cap, whichever comes first. It never waits for the pipes past
 *   that, since a detached child of the program, in a group of its own, may hold them open.
 * - Once the program exits, and at the limit, the call kills the program's group, so no process it
 *   started in that group outlives the call. A program that exited before the limit has answered,
 *   and is not late: its answer is judged.
 * - At the limit the call answers "time". Stdout past STDOUT_CAP bytes kills the group at once and
 *   answers "cap", and the call keeps none of that stdout.
 * - A program that did not exit with 0, by its code or by a signal, answers "error" when stdout is
 *   one JSON object with an `error` text, and "exit" otherwise, with stdout and stderr's tail.
 * - Exit code 0: stdout that is not one JSON value answers "not-json", and a JSON value that fails
 *   checkAnswer answers "wrong" with its problems. Otherwise the call answers "answer".
 * - The call keeps the last `stderrChars` characters of stderr, decoded as UTF-8 across chunks,
 *   and whether stderr was longer.
 */
export function runConnector(call: ProgramCall): Promise<ProgramRun> {
  const limitMs = call.timeoutMs ?? CALL_LIMIT_MS;
  const keep = call.stderrChars ?? STDERR_CHARS;
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(process.execPath, [call.entry, call.verb], { env: call.env, cwd: call.cwd, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (error) {
      resolve({ outcome: "no-start", why: error instanceof Error ? error.message : String(error) });
      return;
    }
    const stdout: Buffer[] = [];
    let stdoutBytes = 0;
    const decoder = new StringDecoder("utf8");
    let stderr = "";
    let stderrCut = false;
    let ending: Ending = { code: null, signal: null };
    let exited = false;
    let grace: NodeJS.Timeout | undefined;
    let settled = false;
    const killGroup = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has no process left.
      }
    };
    const settle = (result: () => ProgramRun) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve(result());
    };
    const judged = () => {
      const read = stderr + decoder.end();
      const tail = { text: read.slice(-keep), cut: stderrCut || read.length > keep };
      return judge(call.verb, Buffer.concat(stdout).toString("utf8"), tail, ending);
    };
    const timer = setTimeout(() => {
      killGroup();
      // A program that exited during its grace has answered, and is not late.
      settle(exited ? judged : () => ({ outcome: "time", limitMs }));
    }, limitMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes <= STDOUT_CAP) {
        stdout.push(chunk);
        return;
      }
      killGroup();
      settle(() => ({ outcome: "cap", capBytes: STDOUT_CAP }));
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const read = stderr + decoder.write(chunk);
      if (read.length > keep) stderrCut = true;
      stderr = read.slice(-keep);
    });
    // A program that exits before it reads its request makes the write fail with EPIPE. Its exit
    // and what it wrote then say what happened.
    child.stdin.on("error", () => {});
    child.on("error", (error) => settle(() => ({ outcome: "no-start", why: error.message })));
    child.on("exit", (code, signal) => {
      ending = { code, signal };
      exited = true;
      killGroup();
      grace = setTimeout(() => settle(judged), EXIT_GRACE_MS);
    });
    child.on("close", (code, signal) => {
      ending = { code, signal };
      settle(judged);
    });
    child.stdin.end(`${JSON.stringify(call.request)}\n`);
  });
}

/** How long a call waits for the program's pipes to close once it has exited. */
const EXIT_GRACE_MS = 250;

/** One JSON value from stdout, or not ok when stdout holds none. */
function parsed(stdout: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(stdout) };
  } catch {
    return { ok: false };
  }
}

/** What the program's stdout, stderr and ending say, by the rules of runConnector. */
function judge(verb: Verb, stdout: string, stderr: StderrTail, ending: Ending): ProgramRun {
  const value = parsed(stdout);
  if (ending.code !== 0) {
    const error = value.ok && typeof value.value === "object" && value.value !== null ? (value.value as { error?: unknown }).error : undefined;
    if (typeof error === "string") return { outcome: "error", error, ...ending };
    return { outcome: "exit", ...ending, stdout, stderr };
  }
  if (!value.ok) return { outcome: "not-json", stdout, stderr };
  const problems = checkAnswer(verb, value.value);
  return problems.length ? { outcome: "wrong", answer: value.value, problems } : { outcome: "answer", answer: value.value };
}
