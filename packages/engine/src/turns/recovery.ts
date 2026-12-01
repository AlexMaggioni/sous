// What a step does when a turn ends with no report. The steps module gives such a turn the silent
// value, which is never read as done. The step then sends the status question once, as a turn of
// its own, and a step that stays silent fails with NO_REPORT. maxRepairs counts the stops the stop
// hook refused and the status questions, per step, and at 0 a silent turn fails at once. The turn
// loop (loop.ts) and a step with until "turn" (session.ts) read each turn's value through here.
// Nothing here does I/O.

import { noReportError, stepLimitError, type WorkflowError } from "../errors.js";
import { WORDS } from "../protocol/words.js";
import { handedOver } from "./status.js";

/** The value of a turn that ended with no report. `refusedStops` and `turns` are set only above 0 and 1. */
export interface SilentTurn {
  status: "silent";
  result: null;
  message: null;
  refusedStops?: number;
  turns?: number;
}

/** True for the value of a turn that ended with no report. */
export function isSilent(value: unknown): value is SilentTurn {
  return value !== null && typeof value === "object" && (value as { status?: unknown }).status === "silent";
}

/** How many stops the stop hook refused in the turn whose value this is. */
function refusedStopsOf(value: unknown): number {
  const count = value !== null && typeof value === "object" ? (value as { refusedStops?: unknown }).refusedStops : undefined;
  return Number.isInteger(count) && (count as number) > 0 ? (count as number) : 0;
}

/**
 * The NO_REPORT error the step fails with after one turn, or undefined when the step goes on.
 * `value` is the turn's value as the step reads it. `turn` is what the step had when it sent the
 * turn: its maxRepairs, the repairs left for the turn, and whether the turn was the status
 * question, as the turn's until carries them. repairs() decides each turn by this rule, and the
 * call's end (turn-end.ts) shows the same.
 */
export function noReportAfter(label: string, value: unknown, turn: { maxRepairs?: number; repairsLeft?: number; statusQuestion?: boolean }): WorkflowError | undefined {
  const { maxRepairs, statusQuestion } = turn;
  const left = turn.repairsLeft ?? maxRepairs ?? 0;
  const stops = refusedStopsOf(value);
  if (maxRepairs !== undefined && stops > left) return noReportError(label, maxRepairs, maxRepairs - left + stops);
  if (!isSilent(value)) return undefined;
  if (statusQuestion) return noReportError(label);
  if (maxRepairs !== undefined && stops >= left) return noReportError(label, maxRepairs);
  return undefined;
}

/**
 * The step's count of refused stops and status questions. `after(value)` reads one turn's value
 * and gives the status question to send next, or undefined when the turn reported. It throws
 * NO_REPORT when the count goes past maxRepairs, even on a turn that reported, when the turn that
 * stayed silent was the status question's, or when maxRepairs leaves no room for one. `left()`
 * is what maxRepairs leaves for the next turn, or undefined with no maxRepairs.
 */
export function repairs(label: string, maxRepairs: number | undefined): { after(value: unknown): string | undefined; left(): number | undefined } {
  let used = 0;
  let asked = false;
  return {
    after(value) {
      const error = noReportAfter(label, value, { ...(maxRepairs === undefined ? {} : { maxRepairs, repairsLeft: maxRepairs - used }), statusQuestion: asked });
      if (error) throw error;
      used += refusedStopsOf(value);
      if (!isSilent(value)) {
        asked = false;
        return undefined;
      }
      used++;
      asked = true;
      return WORDS.statusQuestion;
    },
    left: () => (maxRepairs === undefined ? undefined : maxRepairs - used),
  };
}

/**
 * A step with until "turn" after its first turn, whose value is `value`. Each later turn goes
 * through `ask`, with the count of turns sent so far, the refused stops maxRepairs leaves for it,
 * and whether it is the status question, and counts toward maxTurns. A turn after one that handed
 * the session to the person goes out with no turns left, and the steps module fails it only when
 * it would run the program. A turn that reports a question carries its refused stops, and the
 * steps module gives a turn past them as silent with its count. A silent turn gets the status
 * question as a turn of its own. A turn that reported goes to `next`, which gives the prompt of a
 * turn to go on with, after a question the person answered, or undefined to end. One count of
 * repairs covers every turn of the step. Gives the value of the last turn.
 */
export async function untilReported(
  value: unknown,
  step: { label: string; maxRepairs: number | undefined; maxTurns: number | undefined },
  ask: (prompt: string, sent: number, repairsLeft: number | undefined, statusQuestion: boolean) => Promise<unknown>,
  next: (value: unknown) => Promise<string | undefined> = async () => undefined,
): Promise<unknown> {
  const repaired = repairs(step.label, step.maxRepairs);
  let sent = 1;
  for (let question = repaired.after(value), prompt = question ?? (await next(value)); prompt !== undefined; question = repaired.after(value), prompt = question ?? (await next(value))) {
    if (step.maxTurns !== undefined && sent >= step.maxTurns && !handedOver(value)) throw stepLimitError(step.label, "maxTurns", step.maxTurns);
    value = await ask(prompt, sent, repaired.left(), question !== undefined);
    sent++;
  }
  return value;
}
