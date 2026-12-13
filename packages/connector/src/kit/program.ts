// Runs a connector program once for the kit, through runConnector, which starts it as the
// triggers part does (design 6.1). This file gives the program the kit's own environment and
// folder, and turns what runConnector answers into the kit's sentences.

import { connectorEnv, runConnector } from "../run.js";
import type { ProgramRun } from "../run.js";
import type { Verb } from "../protocol.js";

/**
 * What one call of the program gave: its answer, the problems checkAnswer found in it, or a
 * sentence that says how the call failed.
 */
export type ProgramResult = { answer: unknown } | { problems: string[] } | { failure: string };

/** How much of the program's stderr a failure quotes, from its end. */
const STDERR_TAIL = 400;

/** The time limit as words, such as "1.5 seconds". */
function secondsOf(timeoutMs: number): string {
  const seconds = Math.round(timeoutMs / 100) / 10;
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/**
 * Calls the program once and answers what it gave. The program runs in its folder, with PATH,
 * HOME, TMPDIR and LANG of the kit's own environment and the case's secrets. The rules:
 *
 * - runConnector starts it, stops it at the time limit or past 8 MB of stdout, and judges its
 *   exit and its answer.
 * - A failure is one sentence that starts with "The connector's <verb>", and quotes at most the
 *   last STDERR_TAIL characters of stderr. A program that exits with 0 and writes no JSON value
 *   gets a sentence that says so, never one about its exit code. An error answer with an exit code other than 0 is a
 *   failure that quotes its error, and so is an error answer with exit code 0.
 * - A good answer goes back as it is, and a wrong one as checkAnswer's problems.
 */
export async function runProgram(
  call: { folder: string; entry: string; verb: Verb; request: unknown; secrets: Record<string, string> },
  timeoutMs: number,
): Promise<ProgramResult> {
  const ran = await runConnector({
    entry: call.entry,
    verb: call.verb,
    request: call.request,
    env: connectorEnv(process.env, call.secrets),
    cwd: call.folder,
    timeoutMs,
    stderrChars: STDERR_TAIL,
  });
  return resultOf(`The connector's ${call.verb}`, ran, timeoutMs);
}

/** What runConnector answered, as the kit's result. */
function resultOf(who: string, ran: ProgramRun, timeoutMs: number): ProgramResult {
  switch (ran.outcome) {
    case "answer":
      return { answer: ran.answer };
    case "no-start":
      return { failure: `${who} could not start: ${ran.why}` };
    case "time":
      return { failure: `${who} gave no answer within ${secondsOf(timeoutMs)}, so the kit stopped it.` };
    case "cap":
      return { failure: `${who} wrote more than 8 MB on stdout, so the kit stopped it.` };
    case "error":
      return { failure: `${who} failed: ${ran.error}` };
    case "wrong": {
      const answer = ran.answer;
      if (typeof answer === "object" && answer !== null && "error" in answer) {
        return { failure: `${who} answered an error and exited with 0. A program that fails exits with another code. The error: ${String(answer.error)}` };
      }
      return { problems: ran.problems };
    }
    case "not-json":
      return { failure: stray(who, ran.stdout) ?? ended(who, ran.stdout.trim(), ran.stderr.text.trim(), { code: 0, signal: null }) };
    case "exit":
      return { failure: ended(who, ran.stdout.trim(), ran.stderr.text.trim(), ran) };
  }
}

/**
 * The sentence of a program that exited with 0 and wrote one JSON value with a character around
 * it that trim takes off and JSON does not allow, such as a byte order mark. Undefined when its
 * stdout is no such answer.
 */
function stray(who: string, stdout: string): string | undefined {
  const out = stdout.trim();
  if (!out) return undefined;
  try {
    JSON.parse(out);
  } catch {
    return undefined;
  }
  const before = stdout.replace(/^[ \t\n\r]+/, "");
  const after = stdout.replace(/[ \t\n\r]+$/, "");
  const [character, where] = before.trimStart() !== before ? [before[0]!, "before"] : [after[after.length - 1]!, "after"];
  const code = `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
  return `${who} wrote a JSON answer with ${code} ${where} it, which JSON does not allow. A program writes one JSON value on stdout, with nothing else but spaces and new lines.`;
}

/** The sentence of a program that ended with no answer the kit can use. */
function ended(who: string, out: string, err: string, exit: { code: number | null; signal: NodeJS.Signals | null }): string {
  const tail = err ? ` Its stderr ends: ${err}` : "";
  if (exit.signal) return `${who} was stopped by ${exit.signal} and wrote ${out ? "no full answer" : "no answer"}.${tail}`;
  if (!out) return `${who} exited with code ${exit.code} and wrote no answer.${tail}`;
  try {
    JSON.parse(out);
  } catch {
    return `${who} wrote an answer that is not JSON: ${out.slice(0, STDERR_TAIL)}`;
  }
  return `${who} exited with code ${exit.code}. A program exits with 0 when it answers, and with another code and { "error" } when it fails.${tail}`;
}
