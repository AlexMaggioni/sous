// Codex compacts a thread on its own when its context is full, in the middle of an ordinary turn.
// That compaction is not the step's answer. Only a /compact step ends with "Context compacted". An
// ordinary step whose agent wrote no text and reported done with no result has no answer, so it
// fails with AGENT_EMPTY_OUTPUT as it would with no compaction.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openEndpoint } from "../src/protocol/endpoint.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow } from "../src/workflow.js";
import { fakePlace, onFakes } from "./helpers/fake-steps.js";
import { scriptOf } from "./helpers/protocol-steps.js";

const MODEL = "codex/gpt-6.1-sol";

/** The ordinary turn reports done with no result and no message, writes no text, and compacts. */
const RULES = [{ match: "Tidy the notes", calls: [{ tool: "report", args: { status: "done" } }], answer: "", compacts: true }, { answer: "Done." }];

/** Runs one step on the Codex stand-in with the endpoint open, with more `options` after its
 *  model. Gives the step's result, or the code and message the run stopped with, since a step
 *  that fails pauses the run. */
async function runStep(prompt: string, options = "") {
  const place = fakePlace(RULES);
  const endpoint = await openEndpoint();
  const agent = createSteps(onFakes(place, { endpoint }));
  const script = scriptOf(`return { result: await agent(${JSON.stringify(prompt)}, { label: 'step', model: '${MODEL}'${options} }) }`);
  try {
    return await runWorkflow(script, { agent, persistLogs: false, cwd: place.cwd }).then(
      (run) => JSON.parse(JSON.stringify(run.result)) as { result?: unknown; code?: string; message?: string },
      (error: { code?: string; message?: string }) => ({ result: undefined, code: error.code, message: error.message }),
    );
  } finally {
    await agent.dispose();
    await endpoint.close();
  }
}

describe("a compaction Codex makes on its own", () => {
  it("is not the answer of an ordinary step whose agent wrote no text", async () => {
    const value = await runStep("Tidy the notes.");
    assert.notEqual(value.result, "Context compacted", JSON.stringify(value));
    // AGENT_EMPTY_OUTPUT's message, which the paused run carries.
    assert.match(value.message ?? "", /no assistant output/, JSON.stringify(value));
  });

  it("leaves the answer of a /compact step that needs no report as Context compacted", async () => {
    const value = await runStep("/compact", ", until: 'turn'");
    assert.deepEqual(value, { result: "Context compacted" });
  });
});
