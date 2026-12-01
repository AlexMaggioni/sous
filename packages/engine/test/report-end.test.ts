// A step on the protocol ends on the last accepted report of its turn (scenarios 5 and 6 of the
// engine protocol's ACCEPTANCE.md). A report whose result misfits the schema is refused in the
// same turn, and the agent may report again. A done report with no result gives the turn's last
// text, so a step with no schema still returns text.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RecordedCall } from "../src/protocol/calls.js";
import { WORDS } from "../src/protocol/words.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const report = (args: object) => ({ tool: "report", args });

/** The calls a fake's turn made, as its log line holds them. */
const callsOf = (line: object | undefined) => (line as { calls?: Array<{ tool: string; reply: { text?: string; isError?: boolean } }> } | undefined)?.calls ?? [];

for (const [program, model] of PROGRAMS) {
  describe(`a step that ends on a report, on ${program}`, () => {
    it("ends on the last report of a turn", async () => {
      const rules = [{ match: "Count the files", calls: [report({ status: "done", result: "three" }), report({ status: "done", result: 3 }), report({ status: "done", result: 4 })], answer: "Counted." }];
      const { run, journal, lines } = await runOnEndpoint(rules, scriptOf(`return await agent('Count the files.', { label: 'count', model: '${model}', schema: { type: 'number' } })`));

      assert.equal(run.result, 4, run.logs.join("\n"));
      assert.equal(lines.length, 1, "the step ran one turn");
      const first = callsOf(lines[0])[0];
      assert.equal(first?.reply.isError, true, "the first report was refused");
      assert.ok(first?.reply.text?.startsWith(WORDS.refusals.bad_result), "the reply gives the bad_result refusal");
      assert.match(first?.reply.text ?? "", /does not fit/, "the reply names the misfit");
      assert.equal(journal.length, 1);
      const recorded = journal[0]?.toolCalls ?? [];
      assert.deepEqual(
        recorded.map((call) => [call.tool, (call.args as { result?: unknown }).result, call.reply.accepted, call.reply.accepted ? undefined : call.reply.code]),
        [
          ["report", "three", false, "bad_result"],
          ["report", 3, true, undefined],
          ["report", 4, true, undefined],
        ],
      );
      assert.equal(journal[0]?.recoveries?.refusedCalls, 1, "the journal counts one refused call");
    });

    it("a done report with no result gives the turn's last text", async () => {
      const rules = [{ match: "Fix add", calls: [report({ status: "done" })], answer: "Fixed add in calc.js." }];
      const { run, journal, lines } = await runOnEndpoint(rules, scriptOf(`return await agent('Fix add in calc.js.', { label: 'fix', model: '${model}' })`));

      assert.equal(run.result, "Fixed add in calc.js.", run.logs.join("\n"));
      assert.equal(lines.length, 1, "the step ran one turn");
      assert.deepEqual(
        journal.flatMap((row) => row.toolCalls ?? []).map((call) => [call.tool, call.args, call.reply.accepted]),
        [["report", { status: "done" }, true]],
      );
    });

    it("the step's result equals the result of its last report in the journal", async () => {
      const schema = "{ type: 'object', required: ['fixed', 'file'], properties: { fixed: { type: 'boolean' }, file: { type: 'string' } } }";
      const rules = [{ match: "Fix add", answer: { fixed: true, file: "calc.js" } }];
      const { run, journal } = await runOnEndpoint(rules, scriptOf(`return await agent('Fix add in calc.js so its test passes.', { label: 'fix', model: '${model}', schema: ${schema} })`));

      const reports = journal.flatMap((row) => row.toolCalls ?? []).filter((call: RecordedCall) => call.tool === "report" && call.reply.accepted);
      assert.ok(reports.length > 0, `the journal holds the step's report: ${run.logs.join("\n")}`);
      assert.deepEqual(run.result, (reports.at(-1)!.args as { result?: unknown }).result);
      assert.deepEqual(run.result, { fixed: true, file: "calc.js" });
    });
  });
}
