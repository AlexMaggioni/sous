// A step with a schema whose prompt is a slash command ends on its session's report, as any other
// step does (the deterministic half of scenario 3 of the engine protocol's ACCEPTANCE.md). sous
// sends no turn of its own to ask for the result, and no turn the program gets carries an output
// schema of its own: the schema reaches the agent in the turn's note.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openEndpoint } from "../src/protocol/endpoint.js";
import { createSteps } from "../src/steps/steps.js";
import { runWorkflow } from "../src/workflow.js";
import { fakePlace, onFakes, plantSkill } from "./helpers/fake-steps.js";
import { PROGRAMS, scriptOf } from "./helpers/protocol-steps.js";

const SCHEMA = { type: "object", properties: { passed: { type: "boolean" } }, required: ["passed"] };
const RULES = [{ match: "canary", calls: [{ tool: "report", args: { status: "done", result: { passed: true } } }], answer: "Ran the canary." }];

/** Runs the step on this program's fake with the endpoint open, and gives its result and the fake's turn lines. */
async function runCanary(model: string) {
  const place = fakePlace(RULES);
  plantSkill(place, "canary");
  const endpoint = await openEndpoint();
  const agent = createSteps(onFakes(place, { endpoint }));
  try {
    const run = await runWorkflow(scriptOf(`return await agent('/canary', { label: 'canary', model: '${model}', schema: ${JSON.stringify(SCHEMA)} })`), { agent, persistLogs: false, cwd: place.cwd });
    return { run, lines: place.lines() };
  } finally {
    await agent.dispose();
    await endpoint.close();
  }
}

for (const [program, model] of PROGRAMS) {
  describe(`a slash command step with a schema, on ${program}`, () => {
    it("no turn has the prompt Report on the task you were given.", async () => {
      const { run, lines } = await runCanary(model);

      assert.deepEqual(JSON.parse(JSON.stringify(run.result)), { passed: true }, run.logs.join("\n"));
      assert.ok(lines.length > 0);
      assert.deepEqual(
        lines.filter((line) => line.prompt.split("\n").some((part) => part.startsWith("Report on the task"))).map((line) => line.prompt),
        [],
      );
      for (const line of lines) assert.equal(line.schema ?? null, null, "no turn carries an output schema");
    });
  });
}
