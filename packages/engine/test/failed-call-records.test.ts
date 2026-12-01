// A call whose program fails keeps what the call did before it failed: its end event and its step
// carry the call's recoveries and sous calls, and callRecords gives them for a step with no row.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import type { RecordedCall } from "../src/protocol/calls.js";
import type { RunAgentEndPayload } from "../src/run-events.js";
import { callRecords } from "../src/runs/call-records.js";
import { plantState, testHome } from "../src/testing.js";
import type { JournalEntry } from "../src/workflow-result.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const BOGUS = { tool: "report", args: { status: "bogus" } };
/** A turn that ends silent, then, at the Stop hook's refusal, a refused report and an answer the
 *  model refuses, which fails the call. With retries 0 the run pauses on it. */
const RULES = [
  { match: "^Stop hook feedback", calls: [BOGUS], answer: "I will not.", stop: "refusal" },
  { calls: [], answer: "I looked at calc.js." },
];

const RUN = "mx1aaaaa-failed1";
const at = new Date().toISOString();
const impl = { scope: RUN, key: "fix", label: "fix" };
const refused: RecordedCall = { tool: "report", args: BOGUS.args, session: impl, turn: 0, reply: { accepted: false, code: "bad_arguments", text: "No." } };
const recoveries = { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 };
const row = (index: number, more: Partial<JournalEntry> = {}): JournalEntry => ({ index, hash: `h${index}`, result: "ok", kind: "agent", ...more });

describe("the records of a call that failed", () => {
  it("a call whose program fails after a refused stop and a refused call ends with both, and its step keeps them", async () => {
    const ends: Omit<RunAgentEndPayload, "runId">[] = [];
    const list: WorkflowAgentSnapshot[] = [];
    const run = runOnEndpoint(RULES, scriptOf(`return await agent('Fix add in calc.js.', { label: 'fix', model: 'claude/haiku', retries: 0 })`), {
      onAgentStart: (event) => foldStep(list, { type: "agentStart", ...event }, at),
      onAgentEnd: (event) => {
        ends.push(event);
        foldStep(list, { type: "agentEnd", ...event }, at);
      },
    });

    await assert.rejects(run, { code: "PAUSE_REQUESTED", details: { stepFailed: true, code: "AGENT_EXECUTION_ERROR" } });
    assert.equal(ends.length, 1);
    assert.deepEqual(ends[0]!.recoveries, recoveries);
    assert.deepEqual(
      (ends[0]!.toolCalls ?? []).map((call) => [call.tool, call.reply.accepted, call.args]),
      [["report", false, BOGUS.args]],
    );
    assert.equal(list[0]!.status, "error");
    assert.deepEqual(list[0]!.recoveries, recoveries);
    assert.deepEqual(list[0]!.toolCalls, ends[0]!.toolCalls);
  });

  it("callRecords gives the recoveries and sous calls of a failed step that has no row, and a row once over", () => {
    const { paths } = testHome();
    const failed = { id: 1, label: "fix", prompt: "Fix it.", status: "error" as const, scope: RUN, callIndex: 1, recoveries, toolCalls: [refused] };
    const ended = { id: 0, label: "fix", prompt: "Fix it.", status: "error" as const, scope: RUN, callIndex: 0, recoveries };
    plantState(paths, { status: "paused", startedAt: at, updatedAt: at, logs: [], phases: [], runId: RUN, agents: [ended, failed], journal: [row(0, { recoveries })] });
    assert.deepEqual(callRecords(paths, RUN), [
      { scope: RUN, callIndex: 0, recoveries },
      { scope: RUN, callIndex: 1, toolCalls: [refused], recoveries },
    ]);
  });
});
