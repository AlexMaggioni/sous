// maxRepairs counts a step's refused stops and status questions together. A step whose count goes
// past it fails with NO_REPORT, and the message names maxRepairs, even when its turns report in
// the end (DESIGN.md, the maxRepairs row).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
/** The stop hook's text reaches the fake as the next prompt of the same turn. */
const AFTER_HOOK = { match: "You have not reported", calls: [DONE], answer: "Fixed." };

/** A step with maxRepairs 1 whose check fails the first time, caught, so the script gives its value or its error. */
const script = (model: string) =>
  scriptOf(`let n = 0
try { return { value: await agent('Fix add.', { label: 'fix', model: '${model}', maxRepairs: 1, check: () => { n++; return n > 1 || { ok: false, feedback: 'Add a test for add.' } } }) } } catch (error) { return { code: error.code, message: error.message } }`);

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { value?: unknown; code?: string; message?: string };

for (const [program, model] of PROGRAMS) {
  describe(`a step past its maxRepairs, on ${program}`, () => {
    it("fails with NO_REPORT on refused stops alone, though each turn reports after its refused stop", async () => {
      const rules = [AFTER_HOOK, { match: "Add a test", calls: [], answer: "Added." }, { match: "Fix add", calls: [], answer: "Looked." }];
      const { run, lines } = await runOnEndpoint(rules, script(model));

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.match(result.message ?? "", /maxRepairs \(1\)/);
      assert.equal(lines.filter((line) => line.prompt.startsWith("Add a test")).length, 1, "the step stops after the turn that went past");
    });

    it("fails with NO_REPORT on a status question and a refused stop in its turn", async () => {
      const rules = [
        AFTER_HOOK,
        { match: "with your status", calls: [], answer: "Still looking." },
        { match: "Fix add", calls: [], answer: "Looked.", hooks: false },
      ];
      const { run } = await runOnEndpoint(rules, script(model));

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.match(result.message ?? "", /maxRepairs \(1\)/);
    });

    it("fails with NO_REPORT on status questions alone, when a silent turn finds no room left for one", async () => {
      const rules = [
        { match: "with your status", calls: [DONE], answer: "Fixed." },
        { match: "Add a test", calls: [], answer: "Added.", hooks: false },
        { match: "Fix add", calls: [], answer: "Looked.", hooks: false },
      ];
      const { run } = await runOnEndpoint(rules, script(model));

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.match(result.message ?? "", /maxRepairs \(1\)/);
    });
  });
}
