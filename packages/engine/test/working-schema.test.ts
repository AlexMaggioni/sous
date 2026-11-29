// A working report ends a step with until "turn", so with a schema its result must fit: a misfit,
// or no result at all, is the tool's error in the same turn, as for a done report. With no schema
// a working report with no result gives the turn's text. A step that runs until done goes on after
// a working report, so that report's result is not checked (DESIGN.md, the schema and until rows).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const report = (args: object) => ({ tool: "report", args });

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

/** One step on these options, caught, so the script gives its value or its error. */
const step = (model: string, options: string) =>
  scriptOf(`try { return { value: await agent('Count the files.', { label: 'count', model: '${model}', ${options} }) } } catch (error) { return { code: error.code, message: error.message } }`);

/** Each sous call of the step's turns with whether it was taken and the refusal's code. */
const replies = (journal: Array<{ toolCalls?: Array<{ args: unknown; reply: { accepted: boolean; code?: string } }> }>) =>
  journal.flatMap((row) => row.toolCalls ?? []).map((made) => [made.args, made.reply.accepted, made.reply.code ?? null]);

for (const [program, model] of PROGRAMS) {
  describe(`a working report, on ${program}`, () => {
    for (const [name, misfit] of [
      ["no result", { status: "working", message: "half done" }],
      ["a result that does not fit", { status: "working", message: "half done", result: "three" }],
    ] as const) {
      it(`with until "turn" and a schema, ${name} is refused in the same turn, and the next report gives the value`, async () => {
        const fits = { status: "working", message: "half done", result: 3 };
        const rules = [{ match: "Count", calls: [report(misfit), report(fits)], answer: "Still counting." }];
        const { run, journal, lines } = await runOnEndpoint(rules, step(model, "until: 'turn', schema: { type: 'number' }"));

        assert.deepEqual(plain(run.result), { value: 3 }, run.logs.join("\n"));
        assert.deepEqual(replies(journal), [
          [misfit, false, "bad_result"],
          [fits, true, null],
        ]);
        assert.equal(lines.length, 1, "one turn");
      });
    }

    it(`with until "turn" and a schema, the refusal names the schema again`, async () => {
      const rules = [{ match: "Count", calls: [report({ status: "working", message: "half done" }), report({ status: "working", message: "half done", result: 3 })], answer: "Still counting." }];
      const { journal } = await runOnEndpoint(rules, step(model, "until: 'turn', schema: { type: 'number' }"));

      const refused = journal.flatMap((row) => row.toolCalls ?? []).find((made) => !made.reply.accepted);
      assert.ok(refused?.reply.text.startsWith(WORDS.refusals.bad_result), refused?.reply.text);
      assert.ok(refused?.reply.text.includes(`${WORDS.schemaNote} {"type":"number"}`), refused?.reply.text);
    });

    it(`with until "turn" and no schema, no result gives the turn's text`, async () => {
      const rules = [{ match: "Count", calls: [report({ status: "working", message: "half done" })], answer: "Still counting." }];
      const { run } = await runOnEndpoint(rules, step(model, "until: 'turn'"));

      assert.deepEqual(plain(run.result), { value: "Still counting." }, run.logs.join("\n"));
    });

    it("with until done and a schema, its result is not checked, and the step goes on", async () => {
      const working = { status: "working", message: "half done", result: "three" };
      const rules = [
        { match: "Continue the task", calls: [report({ status: "done", result: 3 })], answer: "Done." },
        { match: "Count", calls: [report(working)], answer: "Still counting." },
      ];
      const { run, journal } = await runOnEndpoint(rules, step(model, "schema: { type: 'number' }"));

      assert.deepEqual(plain(run.result), { value: 3 }, run.logs.join("\n"));
      assert.deepEqual(replies(journal)[0], [working, true, null]);
    });
  });
}
