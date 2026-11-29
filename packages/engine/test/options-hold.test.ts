// A step's options keep their meaning on the protocol (scenario 17 of the engine protocol's
// ACCEPTANCE.md). With ask false a question report is refused and the agent reports again. A step
// that runs one turn with no schema ends with its turn and needs no report. With a schema it ends
// with its turn's report. A check that fails sends its feedback as the next turn.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const report = (args: object) => ({ tool: "report", args });

for (const [program, model] of PROGRAMS) {
  describe(`a step's options on the protocol, on ${program}`, () => {
    it("ask false refuses a question report with ask_off, then the step ends done", async () => {
      const rules = [{ match: "Fix add", calls: [report({ status: "question", message: "Which file?" }), report({ status: "done", result: "Fixed." })], answer: "Fixed." }];
      const { run, journal, lines } = await runOnEndpoint(rules, scriptOf(`return await agent('Fix add.', { label: 'fix', model: '${model}', ask: false })`));

      assert.equal(run.result, "Fixed.", run.logs.join("\n"));
      assert.equal(lines.length, 1, "the step ran one turn");
      assert.deepEqual(
        journal[0]?.toolCalls?.map((call) => [(call.args as { status: string }).status, call.reply.accepted ? "accepted" : call.reply.code]),
        [
          ["question", "ask_off"],
          ["done", "accepted"],
        ],
      );
      assert.equal(journal[0]?.recoveries?.refusedCalls, 1);
    });

    it("until turn with no schema ends with its turn and no report", async () => {
      const rules = [{ match: "Look at add", calls: [], answer: "Looked at add." }];
      const { run, journal, lines } = await runOnEndpoint(rules, scriptOf(`return await agent('Look at add.', { label: 'look', model: '${model}', until: 'turn' })`));

      assert.equal(run.result, "Looked at add.", run.logs.join("\n"));
      assert.deepEqual(
        lines.map((line) => line.prompt),
        ["Look at add."],
        "no stop hook and no status question",
      );
      assert.equal(journal.length, 1);
      assert.equal(journal[0]?.recoveries, undefined);
    });

    it("until turn with a schema ends with the turn's report", async () => {
      const schema = "{ type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } }";
      // The program's own answer says ok, and the report says not ok. The report decides.
      const rules = [{ match: "Check add", calls: [report({ status: "done", result: { ok: false } })], answer: { ok: true } }];
      const { run, journal, lines } = await runOnEndpoint(rules, scriptOf(`return await agent('Check add.', { label: 'check', model: '${model}', until: 'turn', schema: ${schema} })`));

      assert.deepEqual(run.result, { ok: false }, run.logs.join("\n"));
      assert.equal(lines.length, 1);
      assert.equal(journal[0]?.toolCalls?.length, 1);
    });

    it("a check that fails once sends its feedback and passes the second time", async () => {
      const rules = [
        { match: "Add a test for add", calls: [report({ status: "done", result: "Fixed, with a test." })], answer: "Done." },
        { match: "Fix add", calls: [report({ status: "done", result: "Fixed." })], answer: "Done." },
      ];
      const script = scriptOf(`let checks = 0
return await agent('Fix add.', { label: 'fix', model: '${model}', check: (result) => { checks++; return checks > 1 || { ok: false, feedback: 'Add a test for add.' } } })`);
      const { run, journal, lines } = await runOnEndpoint(rules, script);

      assert.equal(run.result, "Fixed, with a test.", run.logs.join("\n"));
      assert.equal(lines.length, 2);
      assert.match(lines[1]?.prompt ?? "", /Add a test for add\./);
      assert.ok(!lines.some((line) => line.prompt === WORDS.statusQuestion));
      assert.deepEqual(
        journal.map((row) => row.toolCalls?.map((call) => (call.args as { result?: unknown }).result)),
        [["Fixed."], ["Fixed, with a test."]],
      );
    });
  });
}
