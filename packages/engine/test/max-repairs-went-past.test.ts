// One call can take more refused stops than its repairs left: a program's result may count one per
// turn it ran, its own turns included (StepResult.refusedStops, at most 1 + ownTurns, and DESIGN.md:
// the refused stops of a turn the program starts by itself count toward maxRepairs). A call of a
// step with until "turn" whose refused stops go past its repairsLeft drops its report and gives the
// silent value with its count. The step's count of repairs then fails it with NO_REPORT and the
// message that says it went past its maxRepairs, even on a turn that reported. No adapter folds a
// program's own turns into its result yet, so a stand-in program gives the count here.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Harness, Step, StepResult } from "@sous-run/harnesses";
import { WorkflowError, WorkflowErrorCode } from "../src/errors.js";
import { openEndpoint } from "../src/protocol/endpoint.js";
import type { StepRequest } from "../src/steps/agent-run.js";
import { runOnHarness } from "../src/steps/on-harness.js";
import { createStepSessions } from "../src/steps/step-session.js";
import { repairs } from "../src/turns/recovery.js";

const SCHEMA = { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } };
const PAST = 'step "check" went past its maxRepairs (1): its turns took 2 refused stops and status questions to report.';
const USAGE = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 };

/** A program whose turn reports done on sous's endpoint and whose result counts two refused stops,
 *  one of them in a turn it started by itself. */
const reportsAfterTwoStops = {
  id: "claude",
  async run(step: Step): Promise<StepResult> {
    const response = await fetch(step.protocol!.url, {
      method: "POST",
      headers: { authorization: `Bearer ${step.protocol!.token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "report", arguments: { status: "done", result: { ok: true } } } }),
    });
    assert.equal(response.status, 200);
    return { sessionId: "00000000-0000-4000-8000-000000000001", model: "haiku", text: "Reported.", usage: USAGE, refusedStops: 2, ownTurns: 1 };
  },
} as unknown as Harness;

/** The value of one call of a step with until "turn" and these limits, on the stand-in program. */
async function oneCall(limits: StepRequest["limits"]): Promise<unknown> {
  const endpoint = await openEndpoint();
  try {
    const call = { label: "check", schema: SCHEMA, limits } as unknown as StepRequest;
    const stop = (message: string) => new WorkflowError(message, WorkflowErrorCode.STEP_LIMIT);
    return await runOnHarness(reportsAfterTwoStops, "Check add.", call, { harness: "claude" }, { cwd: process.cwd(), servers: [], stop, sessions: createStepSessions(endpoint) });
  } finally {
    await endpoint.close();
  }
}

/** The error `fn` throws, or undefined. */
function thrown(fn: () => unknown): { code?: string; message?: string } | undefined {
  try {
    fn();
  } catch (error) {
    return { code: (error as WorkflowError).code, message: (error as Error).message };
  }
  return undefined;
}

describe("a call whose refused stops go past its repairs left", () => {
  it('with until "turn" drops its report for the silent value with its count, and the step goes past maxRepairs 1', async () => {
    const value = await oneCall({ maxRepairs: 1, repairsLeft: 1 });

    assert.deepEqual(value, { status: "silent", result: null, message: null, refusedStops: 2 });
    assert.deepEqual(thrown(() => repairs("check", 1).after(value)), { code: WorkflowErrorCode.NO_REPORT, message: PAST });
  });

  it("within its repairs left gives the reported result", async () => {
    assert.deepEqual(await oneCall({ maxRepairs: 2, repairsLeft: 2 }), { ok: true });
  });

  it("running until done, a turn that reported with two refused stops goes past maxRepairs 1", () => {
    const value = { status: "done", result: { ok: true }, message: null, refusedStops: 2 };

    assert.deepEqual(thrown(() => repairs("check", 1).after(value)), { code: WorkflowErrorCode.NO_REPORT, message: PAST });
    assert.equal(thrown(() => repairs("check", 2).after(value)), undefined);
  });
});
