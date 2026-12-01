// What sous serve gives the page of a step that failed: the recovery counts and the sous calls of
// its last call, as it gives them for a step that ended well. The step runs on the fake programs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { runPage, stepDetail } from "../src/serve/runs.js";
import { fakeWorld, type FakeRule } from "./helpers/fake-world.js";

const PROMPT = "Fix add in calc.js.";
const LOOKED = "I looked at calc.js.";
const BOGUS = { tool: "report", args: { status: "bogus" } };

const script = (model: string, options: string) => `export const meta = { name: 'failing', description: 'A step that fails', place: 'none' }
try { return await agent(${JSON.stringify(PROMPT)}, { label: 'fix', model: '${model}', ${options} }) }
catch (error) { return error.code }`;

/** Runs the workflow on these rules and gives its run's id and what `sous run --json` printed. */
async function failed(t: Parameters<typeof fakeWorld>[0], rules: FakeRule[], model: string, options: string): Promise<{ world: ReturnType<typeof fakeWorld>; runId: string; printed: { status?: string; result?: unknown } }> {
  const world = fakeWorld(t, { rules });
  world.workflow("failing", script(model, options));
  const run = await world.sous("run", "failing", "--wait", "--json");
  return { world, runId: listRecords(world.paths)[0]!.runId, printed: JSON.parse(run.stdout) as { status?: string; result?: unknown } };
}

/** The recoveries of the step the page shows last. */
const lastRecoveries = (world: ReturnType<typeof fakeWorld>, runId: string) => runPage(world.paths, runId).steps.at(-1)?.recoveries;

describe("sous serve's counts for a step that failed", () => {
  it("a step whose program fails after a refused stop and a refused call shows both on the page", async (t) => {
    const rules: FakeRule[] = [
      { match: "^Stop hook feedback", calls: [BOGUS], answer: "I will not.", stop: "refusal" },
      { calls: [], answer: LOOKED },
    ];
    const { world, runId, printed } = await failed(t, rules, "claude/haiku", "retries: 0");
    assert.equal(printed.status, "paused", JSON.stringify(printed));
    assert.deepEqual(lastRecoveries(world, runId), { refusedStops: 1, statusQuestions: 0, refusedCalls: 1 });
    const calls = stepDetail(world.paths, runId, "fix").sousCalls ?? [];
    assert.deepEqual(
      calls.map((call) => [call.tool, call.accepted, call.args]),
      [["report", false, BOGUS.args]],
    );
  });

  for (const [program, model] of [
    ["claude", "claude/haiku"],
    ["codex", "codex/gpt-fake"],
  ] as const) {
    it(`a step that ends NO_REPORT after refused stops shows its counts on the fake ${program}`, async (t) => {
      const { world, runId, printed } = await failed(t, [{ calls: [], answer: LOOKED }], model, "maxRepairs: 1");
      assert.equal(printed.result, "NO_REPORT", JSON.stringify(printed));
      const counts = lastRecoveries(world, runId);
      assert.deepEqual(counts, { refusedStops: 1, statusQuestions: 0, refusedCalls: 0 });
    });

    it(`a step that fails with STEP_LIMIT after a silent turn shows its counts on the fake ${program}`, async (t) => {
      const { world, runId, printed } = await failed(t, [{ calls: [], answer: LOOKED }], model, "maxTurns: 1");
      assert.equal(printed.result, "STEP_LIMIT", JSON.stringify(printed));
      const counts = lastRecoveries(world, runId);
      assert.deepEqual(counts, { refusedStops: 1, statusQuestions: 0, refusedCalls: 0 });
    });
  }
});
