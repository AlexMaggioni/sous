// How the steps module answers a step's `report`, and the report a test's or the dry run's runner
// makes in memory. The endpoint refuses what does not fit the tool itself (protocol/check.ts). The
// steps module refuses what does not fit the step: a question when the step has questions off, and
// a report that ends the step with a result that does not fit the step's schema. In a turn of a
// room's talk, a done or working report ends the turn, and only the decider's carries a result.

import type { CallReply, ReportArgs } from "../protocol/calls.js";
import { WORDS } from "../protocol/words.js";
import type { StepRequest } from "./agent-run.js";
import { fitSchema } from "./answer.js";

/** The decider's result when its report gives none: no decision yet, and nobody named to speak. */
const NO_DECISION = { decision: null, next: null };

/** What a report is checked against: the step's own schema, and whether it has questions off. */
export interface ReportStep {
  /** The step's label, which names the step when every report of its turn was refused. */
  label?: string;
  schema?: unknown;
  ask?: false;
  /** The step runs until done, so its turn's value is the status object. */
  untilDone?: true;
  /**
   * The step's turn is a turn of a room's talk, and who reports it: the room's decider, another
   * member of a room with a decider, or a member of a room with none.
   */
  talk?: "decides" | "member" | "no decider";
}

/** What a report of the turn `call` is checked against: its step, and in a room's talk who reports it. */
export function stepOf(call: Pick<StepRequest, "label" | "schema" | "ask" | "untilDone" | "room" | "sessionKey">): ReportStep {
  const room = call.room?.talk ? call.room : undefined;
  const talk = room === undefined ? undefined : room.decider === undefined ? "no decider" : room.decider === (call.sessionKey ?? call.label) ? "decides" : "member";
  return {
    ...(call.label === undefined ? {} : { label: call.label }),
    ...(call.schema === undefined ? {} : { schema: call.schema }),
    ...(call.ask === false ? { ask: false } : {}),
    ...(call.untilDone ? { untilDone: true } : {}),
    ...(talk === undefined ? {} : { talk }),
  };
}

/**
 * A turn of a room's talk's value from its last accepted done or working report: the status, and
 * for the decider the result, `{ decision, next }`. It has no message, so no step reads it as a
 * turn that did not finish.
 */
export function turnEnd(step: ReportStep, last: ReportArgs): { status: string; result?: unknown } {
  return step.talk === "decides" ? { status: last.status, result: last.result ?? NO_DECISION } : { status: last.status };
}

/**
 * The steps module's answer to a report the endpoint let through. A question with `ask: false` is
 * refused with `ask_off`. A done report's result must fit the step's schema, else it is refused
 * with `bad_result`, and the reply names what did not fit and gives the schema again. A working
 * report of a step that does not run until done ends that step, so its result is checked the same
 * way, and a missing result does not fit. An accepted report keeps its result as the schema
 * converted it. A turn of a room's talk is answered by answerTalk.
 */
export function answerReport(args: ReportArgs, step: ReportStep): { reply: CallReply; taken?: ReportArgs } {
  if (args.status === "question" && step.ask === false) return { reply: { accepted: false, code: "ask_off", text: WORDS.refusals.ask_off } };
  if (step.talk !== undefined && args.status !== "question") return answerTalk(args, step);
  const ends = args.status === "done" || (args.status === "working" && !step.untilDone);
  if (!ends || step.schema === undefined) return { reply: { accepted: true, text: WORDS.reported }, taken: args };
  const fit = args.result === undefined && args.status === "working" ? { ok: false as const, reason: "a working report ends this step, so it needs a result" } : fitSchema(args.result, step.schema);
  if (fit.ok) return { reply: { accepted: true, text: WORDS.reported }, taken: { ...args, result: fit.value } };
  const text = `${WORDS.refusals.bad_result} The result does not fit: ${fit.reason}. ${WORDS.schemaNote} ${JSON.stringify(step.schema)}`;
  return { reply: { accepted: false, code: "bad_result", text } };
}

/**
 * answerReport for a report from a session the person stepped into with `sous join`. sous never
 * sees the text of that turn, so on a step with no schema a done report with no result is refused
 * with bad_result, and the reply asks for the answer in result. A working report with no result
 * is taken, and gives the step no value, so its next turn runs on its program. A turn of a room's
 * talk needs no text, so its done report is answered as answerReport answers it.
 */
export function answerJoinedReport(args: ReportArgs, step: ReportStep): { reply: CallReply; taken?: ReportArgs } {
  if (args.status === "done" && step.schema === undefined && step.talk === undefined && args.result === undefined) return { reply: { accepted: false, code: "bad_result", text: WORDS.joinedNoResult } };
  return answerReport(args, step);
}

/**
 * answerReport for a done or working report in a turn of a room's talk. A member's result is
 * refused with bad_result, and so is any result in a room with no decider: the reply says only the
 * decider's report carries one (WORDS.deciderOnly, WORDS.noDecider). The decider's report with no
 * result is taken as `{ decision: null, next: null }`, and its result must fit the step's schema,
 * the room's decider schema (room/prompt.ts).
 */
function answerTalk(args: ReportArgs, step: ReportStep): { reply: CallReply; taken?: ReportArgs } {
  if (step.talk !== "decides") {
    if (args.result === undefined) return { reply: { accepted: true, text: WORDS.reported }, taken: args };
    const text = `${WORDS.refusals.bad_result} ${step.talk === "member" ? WORDS.deciderOnly : WORDS.noDecider}`;
    return { reply: { accepted: false, code: "bad_result", text } };
  }
  const result = args.result ?? NO_DECISION;
  const fit = step.schema === undefined ? { ok: true as const, value: result } : fitSchema(result, step.schema);
  if (fit.ok) return { reply: { accepted: true, text: WORDS.reported }, taken: { ...args, result: fit.value } };
  const text = `${WORDS.refusals.bad_result} The result does not fit: ${fit.reason}. ${WORDS.schemaNote} ${JSON.stringify(step.schema)}`;
  return { reply: { accepted: false, code: "bad_result", text } };
}
