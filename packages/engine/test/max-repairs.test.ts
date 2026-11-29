// maxRepairs counts the refused stops and status questions of a step on the protocol. It may be 0,
// where a silent turn fails the step at once, so a limit of 0 is taken. A negative limit or one
// that is not a whole number is refused before the step runs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const [, model] = PROGRAMS[0];

/** Runs one step with this maxRepairs, and gives what it returned or the code and message of its error. */
async function withLimit(limit: string) {
  const script = scriptOf(`try { return await agent('Fix add.', { label: 'fix', model: '${model}', maxRepairs: ${limit} }) } catch (error) { return error.code + ': ' + error.message }`);
  const { run, lines } = await runOnEndpoint([{ match: "Fix add", answer: "Fixed." }], script);
  return { result: run.result, turns: lines.length, logs: run.logs.join("\n") };
}

describe("maxRepairs", () => {
  it("takes 0, and a step that reports runs as any other", async () => {
    const { result, turns, logs } = await withLimit("0");
    assert.equal(result, "Fixed.", logs);
    assert.equal(turns, 1);
  });

  for (const limit of ["-1", "1.5"]) {
    it(`refuses ${limit} before the step runs`, async () => {
      const { result, turns } = await withLimit(limit);
      assert.match(String(result), new RegExp(`^${WorkflowErrorCode.SCRIPT_VALIDATION_ERROR}: .*maxRepairs is a whole number of 0 or more`));
      assert.equal(turns, 0);
    });
  }
});
