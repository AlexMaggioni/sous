// The journal counts a status question only on the turn the step sent as one. A script's own
// prompt with the same words is an ordinary turn, and its row counts no recovery.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };

for (const [program, model] of PROGRAMS) {
  describe(`the status question's row, on ${program}`, () => {
    it("is not counted for a script prompt that has the status question's words", async () => {
      const rules = [{ calls: [DONE], answer: "Fixed." }];
      const script = scriptOf(`return await agent(${JSON.stringify(WORDS.statusQuestion)}, { label: 'fix', model: '${model}' })`);
      const { run, journal } = await runOnEndpoint(rules, script);

      assert.equal(run.result, "Fixed.", run.logs.join("\n"));
      assert.equal(journal.length, 1);
      assert.equal(journal[0]?.recoveries, undefined, "the script's own prompt is no status question");
    });
  });
}
