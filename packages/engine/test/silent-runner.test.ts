// A test's or the dry run's runner answers through `report`, as a program does. A turn of such a
// runner that gives a value with no report is silent, as a program's turn with no report is: it
// gets the status question, once, and a step that stays silent fails with NO_REPORT. Its value is
// never read as done, and never skips the step's schema. The turn loop reads a plain value the
// same way.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { createSteps, type InnerRunner } from "../src/steps/steps.js";
import { runUntilDone } from "../src/turns/loop.js";
import { runWorkflow } from "../src/workflow.js";

const meta = "export const meta = { name: 'silent-runner', description: 'a runner that never reports' }";

/** A step that catches its error and gives its code, or its result. */
const caught = (options: string) =>
  `${meta}\ntry { return { result: await agent('Fix add in calc.js.', { label: 'fix'${options} }) } } catch (error) { return { code: error.code, message: error.message } }`;

/** A runner that answers each turn with `value` and never calls report. Each prompt is kept. */
function silentRunner(value: unknown) {
  const prompts: string[] = [];
  const runner: InnerRunner = { run: async (prompt) => (prompts.push(prompt), value) };
  return { prompts, runner };
}

/** Runs `script` with the steps module on `runner`, which gets `report` in place of an endpoint. */
async function onRunner(script: string, runner: InnerRunner) {
  const agent = createSteps({ cwd: process.cwd(), inner: runner });
  try {
    return await runWorkflow(script, { agent, persistLogs: false });
  } finally {
    await agent.dispose();
  }
}

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { result?: unknown; code?: string; message?: string };

describe("a runner's turn with no report", () => {
  it("on a step until done gets the status question, then fails with NO_REPORT, never done", async () => {
    const { prompts, runner } = silentRunner("ok");
    const run = await onRunner(caught(""), runner);

    const value = plain(run.result);
    assert.equal(value.code, "NO_REPORT", JSON.stringify(value));
    assert.equal(value.result, undefined, "the runner's value is not the step's result");
    assert.deepEqual(prompts, ["Fix add in calc.js.", WORDS.statusQuestion]);
  });

  it("on a step with a schema never gives its value as the result", async () => {
    const schema = "{ type: 'object', required: ['n'], properties: { n: { type: 'number' } } }";
    const { prompts, runner } = silentRunner("not an object");
    const run = await onRunner(caught(`, until: 'turn', schema: ${schema}`), runner);

    const value = plain(run.result);
    assert.equal(value.code, "NO_REPORT", JSON.stringify(value));
    assert.equal(value.result, undefined, "the runner's value is not the step's result");
    assert.deepEqual(prompts, ["Fix add in calc.js.", WORDS.statusQuestion]);
  });
});

describe("the turn loop", () => {
  it("does not read a plain value as done: it asks for the status once, then fails with NO_REPORT", async () => {
    const prompts: string[] = [];
    const deps = {
      send: async (prompt: string) => (prompts.push(prompt), "ok"),
      command: async () => ({ code: 0 }),
      join: async () => undefined,
    };
    await assert.rejects(runUntilDone("Fix add in calc.js.", { label: "fix" }, deps), (error: { code?: string }) => {
      assert.equal(error.code, "NO_REPORT");
      return true;
    });
    assert.deepEqual(prompts, ["Fix add in calc.js.", WORDS.statusQuestion]);
  });
});
