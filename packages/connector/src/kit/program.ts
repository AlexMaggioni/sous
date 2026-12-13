// Runs a connector program once, as the triggers part does (design 6.1): `node <entry> <verb>`,
// the request as JSON on stdin, one JSON answer on stdout, and a time limit that kills the
// program's process group.

import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

/** What one call of the program gave: its answer, or a sentence that says how it failed. */
export type ProgramResult = { answer: unknown } | { failure: string };

/** The variables of the kit's own environment that the program gets, besides the case's secrets. */
const PASSED_ON = ["PATH", "HOME", "TMPDIR", "LANG"];

/** How much of the program's stderr a failure quotes, from its end. */
const STDERR_TAIL = 400;

/** The time limit as words, such as "1.5 seconds". */
function secondsOf(timeoutMs: number): string {
  const seconds = Math.round(timeoutMs / 100) / 10;
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/** The environment of a call: PATH, HOME, TMPDIR and LANG when they are set, then the secrets. */
function environment(secrets: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSED_ON) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return { ...env, ...secrets };
}

/** Kills a process group, and ignores a group that is gone. */
function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // The group has no process left.
  }
}

/**
 * Calls the program once and answers what it gave. The program starts with `process.execPath`
 * in its own process group, in its folder, so the kit can kill it with its children. When the
 * time limit runs out, or once the program exits, the kit kills the group, so no child of it
 * lives on. A program that exits before it reads its request closes stdin early: the kit ignores
 * that EPIPE. A failure is one sentence that starts with "The connector's <verb>". An error
 * answer with an exit code other than 0 is a failure that quotes its error. Any other answer goes
 * back as it is, for the caller to check with checkAnswer.
 */
export function runProgram(
  call: { folder: string; entry: string; verb: string; request: unknown; secrets: Record<string, string> },
  timeoutMs: number,
): Promise<ProgramResult> {
  const who = `The connector's ${call.verb}`;
  return new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(process.execPath, [call.entry, call.verb], {
        cwd: call.folder,
        env: environment(call.secrets),
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolve({ failure: `${who} could not start: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    let exit: { code: number | null; signal: NodeJS.Signals | null } = { code: null, signal: null };
    let started = true;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin.on("error", () => {
      // A program that exits before it reads its request closes the pipe: EPIPE, which its exit
      // code explains.
    });
    child.on("error", (error) => {
      started = false;
      clearTimeout(timer);
      resolve({ failure: `${who} could not start: ${error.message}` });
    });
    child.on("exit", (code, signal) => {
      exit = { code, signal };
      clearTimeout(timer);
      killGroup(child.pid);
    });
    child.on("close", () => {
      clearTimeout(timer);
      if (!started) return;
      const out = Buffer.concat(stdout).toString("utf8").trim();
      const err = Buffer.concat(stderr).toString("utf8").trim();
      if (timedOut) resolve({ failure: `${who} gave no answer within ${secondsOf(timeoutMs)}, so the kit stopped it.` });
      else resolve(judgeOutput(who, out, err, exit));
    });
    child.stdin.end(`${JSON.stringify(call.request)}\n`);
  });
}

/** What the program's output and exit say. */
function judgeOutput(who: string, out: string, err: string, exit: { code: number | null; signal: NodeJS.Signals | null }): ProgramResult {
  const tail = err ? ` Its stderr ends: ${err.slice(-STDERR_TAIL)}` : "";
  if (exit.signal) return { failure: `${who} was stopped by ${exit.signal} and wrote ${out ? "no full answer" : "no answer"}.${tail}` };
  if (!out) return { failure: `${who} exited with code ${exit.code} and wrote no answer.${tail}` };
  let answer: unknown;
  try {
    answer = JSON.parse(out);
  } catch {
    return { failure: `${who} wrote an answer that is not JSON: ${out.slice(0, STDERR_TAIL)}` };
  }
  const error = typeof answer === "object" && answer !== null && "error" in answer ? (answer as { error: unknown }).error : undefined;
  if (exit.code !== 0) {
    if (typeof error === "string") return { failure: `${who} failed: ${error}` };
    return { failure: `${who} exited with code ${exit.code}. A program exits with 0 when it answers, and with another code and { "error" } when it fails.${tail}` };
  }
  if (error !== undefined) return { failure: `${who} answered an error and exited with 0. A program that fails exits with another code. The error: ${String(error)}` };
  return { answer };
}
