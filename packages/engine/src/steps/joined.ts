// The calls a person's program made in a session they stepped into with `sous join`, and what they
// do to the step. The worker writes each to the run's journal as it comes, before its reply goes
// back, under the turn the person stepped into: that turn's row keeps them in `joined`
// (run-rows.ts). The session's next turn reads them back, and so does that turn itself when a
// resumed run sends it again. When the last report taken gives the step's value, as the step's own report
// would (on-harness.ts protocolEnd), the turn ends with it and sends its program nothing.

import type { RecordedCall, ReportArgs } from "../protocol/calls.js";
import type { StepRequest } from "./agent-run.js";
import { answerJoinedReport, type ReportStep } from "./report.js";

/** One call from a joined session, as the worker hears it. `call.turn` is the turn the person
 *  stepped into, absent for a session an older sous saved with no call index. `taken` is the
 *  report as the step took it. */
export interface JoinedCall {
  sessionId: string;
  call: Omit<RecordedCall, "turn"> & { turn?: number };
  taken?: ReportArgs;
}

/** True for a turn's value after which its step goes on: working, a question, or no report. */
export function goesOn(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const { status, result } = value as { status?: unknown; result?: unknown };
  return (status === "working" || status === "question" || status === "silent") && result === null;
}

/** What a joined report is checked against: the step of the turn `call`. */
export function stepOf(call: Pick<StepRequest, "label" | "schema" | "ask" | "untilDone">): ReportStep {
  return { ...(call.label === undefined ? {} : { label: call.label }), ...(call.schema === undefined ? {} : { schema: call.schema }), ...(call.ask === false ? { ask: false } : {}), ...(call.untilDone ? { untilDone: true } : {}) };
}

/**
 * The value a turn takes from the joined calls it reads (RunJournal joined). The value is the
 * step's when the last report taken gives one: a question, a done report of a step that runs until
 * done, or a report's result for a one-turn step. A working report of a step that runs until done
 * gives none, and neither do refused calls. The turn then runs on its program.
 */
export function joinedValue(call: StepRequest, calls: readonly RecordedCall[] | undefined): unknown {
  let last: ReportArgs | undefined;
  for (const made of calls ?? []) if (made.tool === "report" && made.reply.accepted) last = answerJoinedReport(made.args as ReportArgs, stepOf(call)).taken ?? last;
  return valueOf(call, last);
}

function valueOf(call: StepRequest, last: ReportArgs | undefined): unknown {
  if (!last) return undefined;
  if (last.status === "question") return { status: "question", result: null, message: last.message ?? "The agent has a question." };
  if (last.result === undefined) return undefined;
  if (!call.untilDone) return last.result;
  return last.status === "done" ? { status: "done", result: last.result, message: last.message ?? null } : undefined;
}
