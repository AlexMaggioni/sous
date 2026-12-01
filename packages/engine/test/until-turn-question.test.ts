// A step with until "turn" and a schema whose turn asks a question waits for the person, then goes
// on with "Continue the task." That turn is one of the step's turns as any other: a silent one gets
// the status question, and the step ends with the session's last report, a value that fits the
// schema (DESIGN.md, the until row).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const SCHEMA = { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } };
const report = (args: object) => ({ tool: "report", args });

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

for (const [program, model] of PROGRAMS) {
  describe(`until "turn" with a schema, after a question, on ${program}`, () => {
    it("a silent continuation gets the status question, and the step returns the report that answers it", async () => {
      const rules = [
        { match: "Continue the task", calls: [], answer: "Went on.", hooks: false },
        { match: "Check add", calls: [report({ status: "question", message: "Which file?" })], answer: "Asked." },
        { match: "with your status", calls: [report({ status: "done", result: { ok: true } })], answer: "Reported." },
      ];
      const script = scriptOf(`try { return { value: await agent('Check add.', { label: 'check', model: '${model}', until: 'turn', schema: ${JSON.stringify(SCHEMA)} }) } } catch (error) { return { code: error.code, message: error.message } }`);
      const { run, lines } = await runOnEndpoint(rules, script, { confirm: async () => "Use calc.js." });

      assert.deepEqual(plain(run.result), { value: { ok: true } }, run.logs.join("\n"));
      assert.deepEqual(
        // Each turn's text comes after the schema note, on its last line.
        lines.map((line) => line.prompt.split("\n").at(-1)),
        ["Check add.", CONTINUE_PROMPT, WORDS.statusQuestion],
        "the question, the continuation after the join, then one status question",
      );
    });
  });
}
