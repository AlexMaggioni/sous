// One turn of a test's or the dry run's runner, which gets `report` and `say` in place of an
// endpoint. Each call is checked as the endpoint and the steps module check a program's, and gets
// the same reply. A turn that says something puts its calls in its row, as a program's does.

import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { CallReply, RecordedCall, ReportArgs, SayArgs } from "../protocol/calls.js";
import { refusalOf } from "../protocol/check.js";
import type { SilentTurn } from "../turns/recovery.js";
import type { StepRequest } from "./agent-run.js";
import { answerReport, stepOf, turnEnd } from "./report.js";
import { answerSay } from "./say.js";
import { grantOf, refOf } from "./step-session.js";

const SILENT: SilentTurn = { status: "silent", result: null, message: null };

/** What a runner's turn may call: report and say, as a program calls sous's tools. */
export interface RunnerTools {
  report(args: ReportArgs): CallReply;
  say(args: SayArgs): CallReply;
}

/**
 * Runs one turn of a test's or the dry run's runner on the step `call`. Each report and say is
 * checked as the endpoint and the steps module check a program's, and gets the same reply. A say
 * is answered against the call's grant (say.ts). In a turn that made a say call, every call,
 * accepted or refused, goes in the turn's row through `call.onRecord`, in the order the runner
 * made them, before the turn's value comes back, so a room hears the turn's say calls as it hears
 * a program's. A turn that only reports records nothing, as before say: its value is its answer.
 *
 * The turn's last accepted report gives its value: the status object for a step that runs until
 * done, the turn's end in a turn of a room's talk (report.ts turnEnd), else the report's result. A
 * question gives its status object on any step, as a program's does, so the step waits for the
 * person. A turn whose reports were all refused fails the step with the last refusal's text, as a
 * recoverable SCHEMA_NONCOMPLIANCE. A turn with no report is silent, as a program's is, so it gets
 * the status question and never counts as done. Only a step with no schema that does not run until
 * done and is no turn of a room's talk needs no report, and gets the runner's own value, as such a
 * step on a program gets its text.
 */
export async function runReporting(call: StepRequest, run: (tools: RunnerTools) => Promise<unknown>): Promise<unknown> {
  const step = stepOf(call);
  const calls: RecordedCall[] = [];
  const recorded = (tool: string, args: unknown, reply: CallReply, message?: RecordedCall["message"]) => {
    calls.push({ tool, args, session: refOf(call), turn: call.callIndex ?? 0, ...(message ? { message } : {}), reply });
    return reply;
  };
  let last: ReportArgs | undefined;
  let refusal: string | undefined;
  let value: unknown;
  try {
    value = await run({
      report: (args) => {
        const refused = refusalOf(["report"], "report", args);
        if (refused !== undefined) {
          refusal = refused.text;
          return recorded("report", args, refused);
        }
        const { reply, taken } = answerReport(args, step);
        if (taken !== undefined) last = taken;
        else if (!reply.accepted) refusal = reply.text;
        return recorded("report", args, reply);
      },
      say: (args) => {
        const refused = refusalOf(["say"], "say", args);
        if (refused !== undefined) return recorded("say", args, refused);
        const { grant, turn } = grantOf(call);
        const { reply, message } = answerSay(grant, turn, args);
        return recorded("say", args, reply, message);
      },
    });
  } finally {
    if (calls.some((made) => made.tool === "say")) call.onRecord?.({ toolCalls: calls });
  }
  if (last === undefined && refusal !== undefined) {
    throw new WorkflowError(refusal, WorkflowErrorCode.SCHEMA_NONCOMPLIANCE, { recoverable: true, ...(step.label === undefined ? {} : { agentLabel: step.label }) });
  }
  if (last === undefined) return !step.untilDone && step.schema === undefined && step.talk === undefined ? value : { ...SILENT };
  if (last.status === "question") return { status: "question", result: null, message: last.message ?? "The agent has a question." };
  if (step.talk !== undefined) return turnEnd(step, last);
  // A done report with no result gives the runner's own value, as a program's gives its last text,
  // and so does a working report that ends a step with no schema.
  const ends = last.status === "done" || (last.status === "working" && !step.untilDone && step.schema === undefined);
  const result = ends && last.result === undefined ? value : last.result;
  return step.untilDone ? { status: last.status, result: result ?? null, message: last.message ?? null } : result;
}
