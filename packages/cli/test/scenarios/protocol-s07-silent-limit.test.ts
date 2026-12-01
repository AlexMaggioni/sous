// A step that fails for its maxTurns right after a silent turn shows that call failed with
// STEP_LIMIT in sous show and the run record, as a step that fails with NO_REPORT does. A step that
// fails for its maxTurns after a turn that reported keeps its call done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listRecords } from "@sous-run/engine";
import { readState } from "@sous-run/engine/testing";
import { fakeWorld, type FakeRule } from "../helpers/fake-world.js";

const PROMPT = "Fix add in calc.js.";
const of = (label: string, rule: FakeRule): FakeRule => ({ system: `Task label: ${label}\\b`, ...rule });

const RULES: FakeRule[] = [
  of("capped", { calls: [], answer: "I looked at calc.js.", hooks: false }),
  of("busy", { calls: [{ tool: "report", args: { status: "working", message: "Half of calc.js is fixed." } }], answer: "Half done.", hooks: false }),
];

/** Two steps with maxTurns: 1 that each catch their error: one silent, one that reports working. */
const script = (model: string) => `export const meta = { name: 'capped', description: 'Agents that reach maxTurns', place: 'none' }
const out = {}
for (const label of ['capped', 'busy']) {
  try { out[label] = await agent(${JSON.stringify(PROMPT)}, { label, model: '${model}', maxTurns: 1 }) }
  catch (error) { out[label] = error.code }
}
return out`;

for (const [program, model] of [
  ["claude", "claude/haiku"],
  ["codex", "codex/gpt-fake"],
] as const) {
  describe(`the status of a call whose step reached maxTurns on the fake ${program}`, () => {
    it("sous show gives a silent call that reached maxTurns error with STEP_LIMIT, and a working call done", async (t) => {
      const world = fakeWorld(t, { rules: RULES });
      world.workflow("capped", script(model));

      const run = await world.sous("run", "capped", "--wait", "--json");
      assert.equal(run.code, 0, `${run.stdout}\n${run.stderr}`);
      assert.deepEqual((JSON.parse(run.stdout) as { result?: unknown }).result, { capped: "STEP_LIMIT", busy: "STEP_LIMIT" });
      const runId = listRecords(world.paths)[0]!.runId;

      const show = await world.sous("show", runId, "--json");
      assert.equal(show.code, 0, show.stderr);
      const steps = (JSON.parse(show.stdout) as { steps: Array<{ label: string; status: string }> }).steps;
      assert.deepEqual(
        steps.map((step) => [step.label, step.status]),
        [
          ["capped", "error"],
          ["busy", "done"],
        ],
      );
      assert.deepEqual(
        readState(world.paths, runId)!.agents.map((agent) => [agent.label, agent.status, agent.errorCode ?? null]),
        [
          ["capped", "error", "STEP_LIMIT"],
          ["busy", "done", null],
        ],
      );
    });
  });
}
