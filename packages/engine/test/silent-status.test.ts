// A call whose turn ended silent is never shown as done (scenario 7 of the engine protocol's
// ACCEPTANCE.md). Its status says silent. When the step then fails with NO_REPORT, its last call
// is failed with that code, as any failed step's call is. A call that reported keeps done.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldStep, type WorkflowAgentSnapshot } from "../src/display.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
/** The status question, as a turn of its own. */
const AFTER_QUESTION = { match: "with your status", calls: [DONE], answer: "Fixed.", hooks: false };
const SILENT = { calls: [], answer: "I looked at calc.js.", hooks: false };

/** A step that catches its error, so the run ends with the script's value. */
const caught = (model: string, options = "") =>
  scriptOf(`try { return await agent('Fix add in calc.js.', { label: 'fix', model: '${model}'${options} }) } catch (error) { return error.code }`);

/**
 * Runs the script and folds each call's start and end into the step list, as the run manager
 * does. A script that throws fails the run, and the list then holds what the calls ended with.
 */
async function steps(rules: object[], script: string, list: WorkflowAgentSnapshot[] = []) {
  const at = () => new Date().toISOString();
  const { run } = await runOnEndpoint(rules, script, {
    onAgentStart: (event) => foldStep(list, { type: "agentStart", ...event }, at()),
    onAgentEnd: (event) => foldStep(list, { type: "agentEnd", ...event }, at()),
  });
  return { run, list };
}

for (const [program, model] of PROGRAMS) {
  describe(`the status of a silent call, on ${program}`, () => {
    it("a step that never reports shows no call done, and its last call failed with NO_REPORT", async () => {
      const { run, list } = await steps([SILENT], caught(model));

      assert.equal(run.result, "NO_REPORT", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["silent", "error"]);
      assert.equal(list[1]!.errorCode, "NO_REPORT");
      assert.equal(list[1]!.recoverable, true);
      assert.match(list[1]!.error ?? "", /fix/);
    });

    it("with maxRepairs 0 the one silent call is failed with NO_REPORT", async () => {
      const { run, list } = await steps([SILENT], caught(model, ", maxRepairs: 0"));

      assert.equal(run.result, "NO_REPORT", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["error"]);
      assert.equal(list[0]!.errorCode, "NO_REPORT");
      assert.match(list[0]!.error ?? "", /maxRepairs/);
    });

    it("a silent turn, then a done report after the status question, shows silent then done", async () => {
      const { run, list } = await steps([AFTER_QUESTION, SILENT], caught(model));

      assert.equal(run.result, "Fixed.", run.logs.join("\n"));
      assert.deepEqual(list.map((step) => step.status), ["silent", "done"]);
      assert.equal(list[1]!.errorCode, undefined);
    });

    it("a step that never reports and is not caught fails the run, and still shows no call done", async () => {
      const script = scriptOf(`return await agent('Fix add in calc.js.', { label: 'fix', model: '${model}' })`);
      const list: WorkflowAgentSnapshot[] = [];
      await assert.rejects(steps([SILENT], script, list), { code: "NO_REPORT" });
      assert.deepEqual(list.map((step) => step.status), ["silent", "error"]);
      assert.equal(list[1]!.errorCode, "NO_REPORT");
    });
  });
}
