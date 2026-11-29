// maxRepairs keeps one count per step over every turn of a step with until "turn" too: the stop
// refused in a turn that reports a question counts with the repairs of the turns after it
// (DESIGN.md, the maxRepairs row). A turn gets the stop hook only while a repair is left for it.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const SCHEMA = { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } };
const report = (args: object) => ({ tool: "report", args });

/** Each turn stops silent once, the hook refuses the stop, and the turn then reports: a question first, then the result. */
const RULES = [
  { match: "You have not reported", times: 1, calls: [report({ status: "question", message: "Which file?" })], answer: "Asked." },
  { match: "You have not reported", calls: [report({ status: "done", result: { ok: true } })], answer: "Reported." },
  { match: "Continue the task", calls: [], answer: "Went on." },
  { match: "Check add", calls: [], answer: "Looked." },
];

/** The step with this maxRepairs, caught, so the script gives its value or its error. */
const script = (model: string, maxRepairs: number) =>
  scriptOf(`try { return { value: await agent('Check add.', { label: 'check', model: '${model}', until: 'turn', maxRepairs: ${maxRepairs}, schema: ${JSON.stringify(SCHEMA)} }) } } catch (error) { return { code: error.code, message: error.message } }`);

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { value?: unknown; code?: string; message?: string };

for (const [program, model] of PROGRAMS) {
  describe(`until "turn" with maxRepairs, on ${program}`, () => {
    it("fails with NO_REPORT when the question's refused stop leaves no room for the status question of the silent continuation", async () => {
      const { run, lines } = await runOnEndpoint(RULES, script(model, 1), { confirm: async () => "Use calc.js." });

      const result = plain(run.result);
      assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
      assert.equal(result.message, 'step "check" ended its turn with no report and its maxRepairs (1) leaves no room for the status question.');
      assert.deepEqual(
        lines.filter((line) => !line.prompt.includes("You have not reported")).map((line) => line.prompt.split("\n").at(-1)),
        ["Check add.", CONTINUE_PROMPT],
        "the question's turn and the continuation, with no turn after",
      );
    });

    it("returns the result when the continuation's refused stop stays within it", async () => {
      const { run } = await runOnEndpoint(RULES, script(model, 2), { confirm: async () => "Use calc.js." });

      assert.deepEqual(plain(run.result), { value: { ok: true } }, run.logs.join("\n"));
    });
  });
}
