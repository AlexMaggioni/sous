// One step's turns until the agent says "done". Each turn is one engine agent() call and one
// journal row, in the step's session. The loop reads only what the journal gives back: a turn's
// status, a check command's exit code and output, a join row's answer. So a resume sends the same
// prompts and finds its rows.
//
// "working" sends CONTINUE_PROMPT, or, while a child the session started runs, waits for the
// session's queue (deps.waitQueue) and sends what it gives. "done" runs the checks, and a failed one
// sends its feedback as the next prompt. Once they pass, the step waits for its children
// (deps.settled) before it gives the result. "question" waits on a join row, then sends
// CONTINUE_PROMPT. A turn with no report gets the status question, once, and a step that stays
// silent fails with NO_REPORT (recovery.ts). maxTurns counts every turn sous sends, status question turns included, and is off
// unless the step sets it. A turn after one that handed the session to the person goes out with no
// turns left, since it may end on their report and send nothing: the steps module fails it only
// when it would run the program. maxRepairs counts the refused stops and the status questions, and
// each turn gets what it leaves, so a turn at 0 gets no stop hook.
// The step's turns share one open program. The loop ends it with deps.end when it returns or
// throws, and before it waits on a join row, so no program runs while a person steps in.

import { WorkflowError, WorkflowErrorCode, stepLimitError } from "../errors.js";
import { CONTINUE_PROMPT, handedOver, readStatus } from "./status.js";
import { isSilent, repairs } from "./recovery.js";
import type { StepUntil } from "./until.js";

/** A check function's verdict: true, false, or { ok, feedback }. */
type CheckFn = (result: unknown, round: number) => unknown;
/** A command run as a code step, a function called with the result, or a list run in order. */
export type Check = string | CheckFn | Array<string | CheckFn>;

/** The loop options a step may set. They never reach the engine. */
export interface LoopOptions {
  /** The step's label. The limit error and a check command's label name it. */
  label: string;
  check?: Check;
  maxTurns?: number;
  maxRepairs?: number;
  ask?: boolean;
  /** The step's folder, where a check command runs. */
  cwd?: string;
  phase?: string;
}

export interface LoopDeps {
  /** Sends one turn in the step's session, with the until the steps module reads. */
  send: (prompt: string, until: StepUntil) => Promise<unknown>;
  /** Runs a check command as a code step that may fail, and gives { code, stdout, stderr }.
   *  `step` is the step's label, and `label` the code step's. */
  command: (command: string, options: { step: string; label: string; cwd?: string; phase?: string }) => Promise<unknown>;
  /** Waits on a join row with the agent's question, until the person has stepped in and left. */
  join: (message: string) => Promise<unknown>;
  /** Closes the program the step's turns kept open. The next turn starts it again with a resume. */
  end?: () => Promise<void>;
  /** The prompt after a working report: at once with no child running, else once the queue holds something (turns/children.ts). */
  waitQueue?: () => Promise<string>;
  /** Waits until no child of the session runs. */
  settled?: () => Promise<void>;
}

/** The names the loop takes off a step's options. */
export const LOOP_KEYS = ["check", "maxTurns", "maxRepairs"] as const;

/** How much of a failed check command's output goes back to the agent: its end. */
const OUTPUT_END = 4000;

function refuse(message: string): never {
  throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
}

const wholeFrom = (value: unknown, least: number) => Number.isInteger(value) && (value as number) >= least;

/** Refuses loop options that are not what the step may set. `where` starts each message. */
export function checkLoopOptions(options: Record<string, unknown>, where: string): void {
  if (options.ask !== undefined && typeof options.ask !== "boolean") refuse(`${where}: ask is true or false`);
  if (options.until !== undefined && options.until !== "turn" && options.until !== "done") refuse(`${where}: until is "turn" or "done"`);
  if (options.maxTurns !== undefined && !wholeFrom(options.maxTurns, 1)) refuse(`${where}: maxTurns is a whole number of at least 1`);
  if (options.maxRepairs !== undefined && !wholeFrom(options.maxRepairs, 0)) refuse(`${where}: maxRepairs is a whole number of 0 or more`);
  const check = options.check;
  if (check === undefined) return;
  const one = (value: unknown) => (typeof value === "string" && value.trim() !== "") || typeof value === "function";
  const fits = Array.isArray(check) ? check.length > 0 && check.every(one) : one(check);
  if (!fits) refuse(`${where}: check is a command, a function, or a non-empty list of them`);
}

/** The keys a turn's status value may have: the status object's, and what the steps module adds. */
const STATUS_KEYS = new Set(["status", "result", "message", "turns", "refusedStops"]);

/**
 * A turn's value as a status. The silent value of a turn with no report stays silent, and so does
 * any other value that is not a status, since nothing is read as done unless the turn reported it.
 * `turns` is how many turns the call sent.
 */
function statusOf(value: unknown): { status: string; result: unknown; message: string | null; turns: number } {
  const turns = (value as { turns?: unknown } | null)?.turns;
  const counted = Number.isInteger(turns) && (turns as number) > 1 ? (turns as number) : 1;
  if (isSilent(value)) return { status: "silent", result: null, message: null, turns: counted };
  const status = readStatus(value);
  const keys = value !== null && typeof value === "object" ? Object.keys(value) : [];
  if (!status || !keys.every((key) => STATUS_KEYS.has(key))) return { status: "silent", result: null, message: null, turns: 1 };
  return { ...status, turns: counted };
}

/** True when a turn of a step that runs until done reads as silent: no status, so never done. */
export const readsSilent = (value: unknown): boolean => statusOf(value).status === "silent";

/** Runs the step's turns until "done" and its checks pass, and gives the done result. */
export async function runUntilDone(prompt: string, options: LoopOptions, deps: LoopDeps): Promise<unknown> {
  const checks = options.check === undefined ? [] : Array.isArray(options.check) ? options.check : [options.check];
  try {
    return await turns(prompt, checks, options, deps);
  } finally {
    await deps.end?.();
  }
}

/** The loop itself: turns until "done" and passing checks. */
async function turns(prompt: string, checks: Array<string | CheckFn>, options: LoopOptions, deps: LoopDeps): Promise<unknown> {
  let sent = 0;
  let rounds = 0;
  let next = prompt;
  const repaired = repairs(options.label, options.maxRepairs);
  let handed = false;
  let asking = false;
  for (;;) {
    if (options.maxTurns !== undefined && sent >= options.maxTurns && !handed) throw stepLimitError(options.label, "maxTurns", options.maxTurns);
    const until: StepUntil = {
      end: "done",
      ...(options.ask === undefined ? {} : { ask: options.ask }),
      ...(options.maxRepairs === undefined ? {} : { maxRepairs: options.maxRepairs, repairsLeft: repaired.left() }),
      ...(options.maxTurns === undefined ? {} : { maxTurns: options.maxTurns, turnsLeft: Math.max(0, options.maxTurns - sent) }),
      ...(asking ? { statusQuestion: true as const } : {}),
    };
    const value = await deps.send(next, until);
    handed = handedOver(value);
    const turn = statusOf(value);
    sent += turn.turns;
    const question = repaired.after(turn.status === "silent" && !isSilent(value) ? { status: "silent" } : value);
    asking = question !== undefined;
    if (question !== undefined) {
      next = question;
      continue;
    }
    if (turn.status === "working") {
      // With no turn left the next one fails at once, and after a turn the person stepped into it goes on.
      const limited = options.maxTurns !== undefined && sent >= options.maxTurns;
      next = deps.waitQueue && !limited && !handed ? await deps.waitQueue() : CONTINUE_PROMPT;
      continue;
    }
    if (turn.status === "question") {
      await deps.end?.();
      await deps.join(turn.message ?? "The agent has a question.");
      next = CONTINUE_PROMPT;
      continue;
    }
    rounds++;
    const feedback = await failedCheck(checks, turn.result, rounds, options, deps);
    if (feedback === undefined) {
      await deps.settled?.();
      return turn.result;
    }
    next = feedback;
  }
}

/** Runs the checks in order and gives the first failure's feedback, or undefined when all pass. */
async function failedCheck(checks: Array<string | CheckFn>, result: unknown, round: number, options: LoopOptions, deps: LoopDeps): Promise<string | undefined> {
  for (const check of checks) {
    const feedback = typeof check === "string" ? await commandCheck(check, options, deps) : functionCheck(await check(result, round), options.label);
    if (feedback !== undefined) return feedback;
  }
  return undefined;
}

async function commandCheck(command: string, options: LoopOptions, deps: LoopDeps): Promise<string | undefined> {
  const ran = (await deps.command(command, {
    step: options.label,
    label: `${options.label}: check`,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.phase === undefined ? {} : { phase: options.phase }),
  })) as { code?: unknown; stdout?: unknown; stderr?: unknown } | null;
  if (ran?.code === 0) return undefined;
  const output = [ran?.stdout, ran?.stderr].filter((part): part is string => typeof part === "string" && part.trim() !== "").join("\n").trim();
  const end = output.length > OUTPUT_END ? `...${output.slice(-OUTPUT_END)}` : output;
  return `The check \`${command}\` failed with exit code ${String(ran?.code)}${end ? `:\n\n${end}` : "."}\n\nFix it, then finish the task.`;
}

/** A check function's verdict as feedback, or undefined when it passes. */
function functionCheck(verdict: unknown, label: string): string | undefined {
  if (verdict === true) return undefined;
  if (verdict === false) return "A check of your answer did not pass. Look at the task again, then finish it.";
  if (verdict !== null && typeof verdict === "object" && typeof (verdict as { ok?: unknown }).ok === "boolean") {
    const { ok, feedback } = verdict as { ok: boolean; feedback?: unknown };
    if (ok) return undefined;
    if (typeof feedback === "string" && feedback.trim()) return feedback;
    return functionCheck(false, label);
  }
  return refuse(`step "${label}": a check function returns true, false or { ok, feedback }, not ${JSON.stringify(verdict) ?? String(verdict)}`);
}
