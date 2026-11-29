// How the steps module answers a step's `report`, and the report a test's or the dry run's runner
// makes in memory. The endpoint refuses what does not fit the tool itself (protocol/check.ts). The
// steps module refuses what does not fit the step: a question when the step has questions off, and
// a report that ends the step with a result that does not fit the step's schema.

import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { CallReply, ReportArgs } from "../protocol/calls.js";
import { refusalOf } from "../protocol/check.js";
import { WORDS } from "../protocol/words.js";
import { fitSchema } from "./answer.js";

/** What a report is checked against: the step's own schema, and whether it has questions off. */
export interface ReportStep {
  /** The step's label, which names the step when every report of its turn was refused. */
  label?: string;
  schema?: unknown;
  ask?: false;
  /** The step runs until done, so its turn's value is the status object. */
  untilDone?: true;
}

/**
 * The steps module's answer to a report the endpoint let through. A question with `ask: false` is
 * refused with `ask_off`. A done report's result must fit the step's schema, else it is refused
 * with `bad_result`, and the reply names what did not fit and gives the schema again. A working
 * report of a step that does not run until done ends that step, so its result is checked the same
 * way, and a missing result does not fit. An accepted report keeps its result as the schema
 * converted it.
 */
export function answerReport(args: ReportArgs, step: ReportStep): { reply: CallReply; taken?: ReportArgs } {
  if (args.status === "question" && step.ask === false) return { reply: { accepted: false, code: "ask_off", text: WORDS.refusals.ask_off } };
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
 * is taken, and gives the step no value, so its next turn runs on its program.
 */
export function answerJoinedReport(args: ReportArgs, step: ReportStep): { reply: CallReply; taken?: ReportArgs } {
  if (args.status === "done" && step.schema === undefined && args.result === undefined) return { reply: { accepted: false, code: "bad_result", text: WORDS.joinedNoResult } };
  return answerReport(args, step);
}

/**
 * Runs one turn of a test's or the dry run's runner, which gets `report` in place of an endpoint.
 * Each report is checked as the endpoint and the steps module check a program's, and gets the
 * same reply. The turn's last accepted report gives its value: the status object for a step that
 * runs until done, else the report's result. A turn whose reports were all refused fails the step
 * with the last refusal's text, as a recoverable SCHEMA_NONCOMPLIANCE. A turn with no report
 * gives the runner's own value, as before the protocol, until the steps module reads such a turn
 * as silent.
 */
export async function runReporting(step: ReportStep, run: (report: (args: ReportArgs) => CallReply) => Promise<unknown>): Promise<unknown> {
  let last: ReportArgs | undefined;
  let refusal: string | undefined;
  const value = await run((args) => {
    const refused = refusalOf(["report"], "report", args);
    if (refused !== undefined) {
      refusal = refused.text;
      return refused;
    }
    const { reply, taken } = answerReport(args, step);
    if (taken !== undefined) last = taken;
    else if (!reply.accepted) refusal = reply.text;
    return reply;
  });
  if (last === undefined && refusal !== undefined) {
    throw new WorkflowError(refusal, WorkflowErrorCode.SCHEMA_NONCOMPLIANCE, { recoverable: true, ...(step.label === undefined ? {} : { agentLabel: step.label }) });
  }
  if (last === undefined) return value;
  // A done report with no result gives the runner's own value, as a program's gives its last text,
  // and so does a working report that ends a step with no schema.
  const ends = last.status === "done" || (last.status === "working" && !step.untilDone && step.schema === undefined);
  const result = ends && last.result === undefined ? value : last.result;
  return step.untilDone ? { status: last.status, result: result ?? null, message: last.message ?? null } : result;
}
