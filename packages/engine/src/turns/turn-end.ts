// What a call's end says of its turn, for the step list. A turn that ended with no report is
// silent, never done. NO_REPORT, and STEP_LIMIT right after a silent turn, are thrown after the
// call has returned, so the end carries them already, and the call that ends the step that way
// shows failed. Nothing here does I/O.

import { stepLimitError } from "../errors.js";
import { projectRecordedError } from "../recorded-error.js";
import type { FailedCallRecord, RunAgentEndPayload } from "../run-events.js";
import { readsSilent } from "./loop.js";
import { isSilent, noReportAfter } from "./recovery.js";
import { handedOver } from "./status.js";
import type { StepUntil, Until } from "./until.js";

type End = Omit<RunAgentEndPayload, "runId" | "scope" | "callIndex">;

/**
 * A call's end as the step list shows it. A call with no until, or whose end has an error, stays
 * as it is. A turn that reads as silent gets `silent`: a step that runs until done reads any value
 * with no status as silent (loop.ts), and a step with until "turn" only the silent value. When the
 * step fails with NO_REPORT after this turn, as recovery.ts decides it from what the until
 * carries, or a silent turn used the turns its maxTurns left, the end gets that error instead. The
 * journal row keeps the turn's value, so a replay of the row ends the same.
 */
export function turnEnd<E extends End>(event: E, until: Until | undefined): E {
  if (event.error !== undefined || until === undefined) return event;
  const untilDone = typeof until === "string" ? until === "done" : until.end === "done";
  const silent = untilDone ? readsSilent(event.result) : isSilent(event.result);
  // The loop reads a value with no status as silent, with no refused stops.
  const read = silent && !isSilent(event.result) ? { status: "silent" } : event.result;
  const limits = typeof until === "string" ? {} : until;
  const error = noReportAfter(event.label, read, limits) ?? (silent ? limitAfter(event.label, event.result, limits, untilDone) : undefined);
  if (error) return { ...event, error: error.message, errorCode: error.code, recoverable: error.recoverable, errorRecord: projectRecordedError(error) };
  return silent ? { ...event, silent: true } : event;
}

/**
 * A call's end with what the call did, when the end has an error: the record's sous calls, joined
 * calls, recoveries and subagents, copied. An end with no error stays as it is, since its journal
 * row keeps them.
 */
export function failedEnd<E extends End>(event: E, record: FailedCallRecord | undefined): E {
  if (event.error === undefined || record === undefined) return event;
  const { toolCalls, joined, recoveries, subagents } = structuredClone(record);
  return { ...event, ...(toolCalls ? { toolCalls } : {}), ...(joined ? { joined } : {}), ...(recoveries ? { recoveries } : {}), ...(subagents ? { subagents } : {}) };
}

/**
 * The STEP_LIMIT a step fails with before its status question, when the silent turn whose value
 * this is used the turns its maxTurns left. The loop (loop.ts) and a step with until "turn"
 * (untilReported in recovery.ts) throw it by this count: a call of a step that runs until done
 * counts the program turns its value names, and a call of a step with until "turn" counts one.
 */
function limitAfter(label: string, value: unknown, until: Partial<StepUntil>, untilDone: boolean) {
  const { maxTurns, turnsLeft } = until;
  if (maxTurns === undefined || turnsLeft === undefined || handedOver(value)) return undefined;
  const named = isSilent(value) && untilDone && Number.isInteger(value.turns) ? (value.turns as number) : 1;
  return turnsLeft <= Math.max(1, named) ? stepLimitError(label, "maxTurns", maxTurns) : undefined;
}
