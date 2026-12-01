// maxRepairs counts a step's refused stops and status questions together. A silent turn that finds
// no room left for the status question fails the step with NO_REPORT, and the message names
// maxRepairs (DESIGN.md, the maxRepairs row). A turn gets the stop hook only while a repair is left
// for it, so here a refused stop or a status question uses up the room, and a later turn ends
// silent. max-repairs-went-past.test.ts covers a call whose refused stops go past what is left.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

/** The message of a step that ends silent with no room left for the status question. */
const noRoom = (max: number) => `step "fix" ended its turn with no report and its maxRepairs (${max}) leaves no room for the status question.`;

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
/** The stop hook's text reaches the fake as the next prompt of the same turn. */
const AFTER_HOOK = { match: "You have not reported", calls: [DONE], answer: "Fixed." };

/** A step with maxRepairs `max` whose check fails the first time, caught, so the script gives its value or its error. */
const script = (model: string, max = 1) =>
  scriptOf(`let n = 0
try { return { value: await agent('Fix add.', { label: 'fix', model: '${model}', maxRepairs: ${max}, check: () => { n++; return n > 1 || { ok: false, feedback: 'Add a test for add.' } } }) } } catch (error) { return { code: error.code, message: error.message } }`);

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { value?: unknown; code?: string; message?: string };

for (const [program, model] of PROGRAMS) {
  describe(`a step with no room left in its maxRepairs, on ${program}`, () => {
    it("fails with NO_REPORT when a refused stop leaves no room for the status question of a later silent turn", async () => {
      const rules = [AFTER_HOOK, { match: "Add a test", calls: [], answer: "Added." }, { match: "Fix add", calls: [], answer: "Looked." }];
      const { run, lines } = await runOnEndpoint(rules, script(model));

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.equal(result.message, noRoom(1));
      assert.equal(lines.filter((line) => line.prompt.startsWith("Add a test")).length, 1, "the step stops after the silent turn");
    });

    // The status question's turn gets the stop hook only while a repair is left after it, so this
    // step has maxRepairs 2: the status question and the stop refused in its turn take both.
    it("fails with NO_REPORT when a status question and the stop refused in its turn leave no room for a later one", async () => {
      const rules = [
        AFTER_HOOK,
        { match: "with your status", calls: [], answer: "Still looking." },
        { match: "Add a test", calls: [], answer: "Added.", hooks: false },
        { match: "Fix add", calls: [], answer: "Looked.", hooks: false },
      ];
      const { run, lines } = await runOnEndpoint(rules, script(model, 2));

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.equal(result.message, noRoom(2));
      assert.equal(lines.filter((line) => line.prompt.startsWith("Call mcp__sous__report with your status")).length, 1, "one status question");
      assert.equal(lines.filter((line) => line.prompt.includes("You have not reported")).length, 1, "the stop hook refused one stop, in the status question's turn");
      assert.equal(lines.filter((line) => line.prompt.startsWith("Add a test")).length, 1, "the check's turn ran once the status question's turn reported");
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
      assert.equal(result.message, noRoom(1));
    });
  });
}
