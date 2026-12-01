// A one-turn step with a schema keeps its program open until the step ends, on every program. Its
// first turn may be silent, and then the status question goes on in the same program: a Codex
// thread whose command ran no turn has no rollout that a new program could resume. The step's end
// closes the program once, whether the second turn reports, fails, or stays silent.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentRunner } from "../src/steps/agent-runner.js";
import { runWorkflow } from "../src/workflow.js";

const schema = "{ type: 'object', required: ['s'], properties: { s: { type: 'string' } } }";
const script = `export const meta = { name: 'hold', description: 'a one-turn step with a schema' }
try { return { result: await agent('/goal', { label: 'goal', until: 'turn', schema: ${schema} }) } } catch (error) { return { code: error.code } }`;

const SESSION = { sessionId: "sess-a", backendId: "claude", cwd: "/w", reopen: { load: true, resume: true, list: true } };

/** Runs the step on a runner whose first turn is silent and whose second turn does `second`. It
 *  records each turn's hold flag and each release, in order. A turn of this runner gives the step's
 *  value itself, as a runner with no endpoint does. */
async function run(second: () => unknown) {
  const events: string[] = [];
  let turns = 0;
  const runner: AgentRunner = {
    async run(_prompt, request) {
      turns++;
      request.onSessionOpen?.(SESSION);
      events.push(`turn ${turns} hold ${request.hold === true}`);
      return turns === 1 ? { status: "silent", result: null, message: null } : second();
    },
    async release(sessionId) {
      events.push(`release ${sessionId}`);
    },
  } as AgentRunner;
  // A turn that fails pauses the run on the step, so the run itself rejects.
  const value = await runWorkflow(script, { agent: runner, persistLogs: false }).then(
    (done) => JSON.parse(JSON.stringify(done.result)) as { result?: unknown; code?: string },
    (error: { code?: string }) => ({ code: error.code }),
  );
  return { events, value };
}

const HELD = ["turn 1 hold true", "turn 2 hold true", "release sess-a"];

describe("a one-turn step with a schema whose first turn is silent", () => {
  it("keeps its program for the status question and closes it when the report ends the step", async () => {
    const { events, value } = await run(() => ({ s: "ok" }));
    assert.deepEqual(value, { result: { s: "ok" } });
    assert.deepEqual(events, HELD);
  });

  it("closes its program when the status question's turn fails and the run pauses on the step", async () => {
    const { events, value } = await run(() => {
      throw Object.assign(new Error("boom"), { code: "AGENT_EXECUTION_ERROR" });
    });
    assert.equal(value.code, "PAUSE_REQUESTED", "the run pauses on the step");
    assert.deepEqual(events, HELD);
  });

  it("closes its program when the status question's turn is silent too", async () => {
    const { events, value } = await run(() => ({ status: "silent", result: null, message: null }));
    assert.equal(value.code, "NO_REPORT");
    assert.deepEqual(events, HELD);
  });
});
