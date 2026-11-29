// A step that fails for its maxTurns right after a silent turn shows that turn's call failed with
// STEP_LIMIT, never silent alone or done, as a step that fails with NO_REPORT does. A step that
// fails for its maxTurns after a turn that reported keeps its call done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const SILENT = { calls: [], answer: "I looked at calc.js.", hooks: false };
const SCHEMA = "{ type: 'object', required: ['n'], properties: { n: { type: 'number' } } }";
const WORKING = { calls: [{ tool: "report", args: { status: "working", message: "Half of calc.js is fixed." } }], answer: "Half done.", hooks: false };

/** A step that catches its error, so the run ends with the script's value. */
const caught = (model: string, options: string) =>
  scriptOf(`try { return await agent('Fix add in calc.js.', { label: 'fix', model: '${model}'${options} }) } catch (error) { return error.code }`);

/** Runs the script and folds each call's start and end into the step list, as the run manager does. */
async function steps(rules: object[], script: string) {
  const list: WorkflowAgentSnapshot[] = [];
  const at = () => new Date().toISOString();
  const { run } = await runOnEndpoint(rules, script, {
    onAgentStart: (event) => foldStep(list, { type: "agentStart", ...event }, at()),
    onAgentEnd: (event) => foldStep(list, { type: "agentEnd", ...event }, at()),
  });
  return { run, list };
}

for (const [program, model] of PROGRAMS) {
  describe(`the status of a call whose step reached maxTurns, on ${program}`, () => {
    it("with maxTurns 1 the one silent call is failed with STEP_LIMIT", async () => {
      const { run, list } = await steps([SILENT], caught(model, ", maxTurns: 1"));

      assert.equal(run.result, "STEP_LIMIT", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["error"]);
      assert.equal(list[0]!.errorCode, "STEP_LIMIT");
      assert.match(list[0]!.error ?? "", /maxTurns \(1\)/);
    });

    // With until "turn", only a step with a schema needs a report, so only its turn can be silent.
    it("with until turn, a schema and maxTurns 1 the one silent call is failed with STEP_LIMIT", async () => {
      const { run, list } = await steps([SILENT], caught(model, `, until: 'turn', maxTurns: 1, schema: ${SCHEMA}`));

      assert.equal(run.result, "STEP_LIMIT", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["error"]);
      assert.equal(list[0]!.errorCode, "STEP_LIMIT");
    });

    it("with maxTurns 1 a call that reported working keeps done when the step fails with STEP_LIMIT", async () => {
      const { run, list } = await steps([WORKING], caught(model, ", maxTurns: 1"));

      assert.equal(run.result, "STEP_LIMIT", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["done"]);
      assert.equal(list[0]!.errorCode, undefined);
    });
  });
}
