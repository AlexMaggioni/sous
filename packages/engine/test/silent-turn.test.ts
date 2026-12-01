// A turn that ends with no report is never read as done (scenario 7 of the engine protocol's
// ACCEPTANCE.md). The stop hook refuses the stop once and the agent goes on in the same turn. A
// turn that still ends silent gets the status question, once, as a turn of its own. A step that
// stays silent fails with NO_REPORT, which the script can catch. maxRepairs counts the refused
// stops and status questions, and at 0 a silent turn fails at once. maxTurns counts the status
// question as a turn sous sent.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WORDS } from "../src/protocol/words.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const DONE = { tool: "report", args: { status: "done", result: "Fixed." } };
/** The stop hook's text reaches the fake as the next prompt of the same turn. */
const AFTER_HOOK = { match: "You have not reported to sous", calls: [DONE], answer: "Fixed." };
/** The status question, as a turn of its own. */
const AFTER_QUESTION = { match: "with your status", calls: [DONE], answer: "Fixed." };

/** A step that catches its error and gives its code and message, or its result. */
const caught = (model: string, options = "") =>
  scriptOf(`try { return { result: await agent('Fix add in calc.js.', { label: 'fix', model: '${model}'${options} }) } } catch (error) { return { code: error.code, message: error.message, recoverable: error.recoverable } }`);

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

/** The turns the fake got with the status question as their prompt. */
const questions = (lines: Array<{ prompt: string }>) => lines.filter((line) => line.prompt === WORDS.statusQuestion);

for (const [program, model] of PROGRAMS) {
  describe(`a silent turn, on ${program}`, () => {
    it("a refused stop, then a report in the same turn, ends done with one recovery", async () => {
      const rules = [AFTER_HOOK, { match: "Fix add", calls: [], answer: "I looked at calc.js." }];
      const { run, journal, lines } = await runOnEndpoint(rules, caught(model));

      assert.deepEqual(plain(run.result), { result: "Fixed." }, run.logs.join("\n"));
      assert.equal(questions(lines).length, 0, "no status question");
      assert.deepEqual(
        journal.map((row) => row.recoveries),
        [{ refusedStops: 1, statusQuestions: 0, refusedCalls: 0 }],
      );
    });

    it("with no hook, the status question, then a report, ends done with one recovery", async () => {
      const rules = [AFTER_QUESTION, { match: "Fix add", calls: [], answer: "I looked at calc.js.", hooks: false }];
      const { run, journal, lines } = await runOnEndpoint(rules, caught(model));

      assert.deepEqual(plain(run.result), { result: "Fixed." }, run.logs.join("\n"));
      assert.equal(questions(lines).length, 1, "one status question");
      assert.deepEqual(
        journal.map((row) => row.recoveries),
        [undefined, { refusedStops: 0, statusQuestions: 1, refusedCalls: 0 }],
      );
    });

    it("a step that never reports fails with NO_REPORT after one status question, and the script catches it", async () => {
      const rules = [{ calls: [], answer: "I looked at calc.js." }];
      const { run, journal, lines } = await runOnEndpoint(rules, caught(model));

      assert.equal((run.result as { code?: string }).code, "NO_REPORT", run.logs.join("\n"));
      assert.equal((run.result as { recoverable?: boolean }).recoverable, true, "NO_REPORT is recoverable");
      // runWorkflow returned the script's own value, so the script caught the error.
      assert.equal(questions(lines).length, 1, "one status question");
      assert.equal(journal.filter((row) => row.recoveries?.statusQuestions === 1).length, 1);
      assert.ok(journal.length > 0);
      for (const row of journal) assert.notEqual((row.result as { status?: string } | null)?.status, "done", "no row is done");
    });

    it("with maxRepairs 0 a silent turn fails with NO_REPORT and no status question", async () => {
      const rules = [AFTER_HOOK, AFTER_QUESTION, { calls: [], answer: "I looked at calc.js." }];
      const { run, journal, lines } = await runOnEndpoint(rules, caught(model, ", maxRepairs: 0"));

      const { code, message } = run.result as { code?: string; message?: string };
      assert.equal(code, "NO_REPORT", run.logs.join("\n"));
      assert.match(message ?? "", /maxRepairs/);
      assert.equal(questions(lines).length, 0, "no status question");
      assert.equal(lines.length, 1, "no turn after the silent one, and no stop the hook refused");
      assert.deepEqual(
        journal.map((row) => row.recoveries),
        [undefined],
      );
    });

    it("maxTurns counts the status question", async () => {
      const rules = [AFTER_QUESTION, { match: "Fix add", calls: [], answer: "I looked at calc.js.", hooks: false }];
      const one = await runOnEndpoint(rules, caught(model, ", maxTurns: 1"));
      assert.equal((one.run.result as { code?: string }).code, "STEP_LIMIT", one.run.logs.join("\n"));
      assert.match((one.run.result as { message?: string }).message ?? "", /maxTurns/);
      assert.equal(questions(one.lines).length, 0, "maxTurns left no room for the status question");

      const two = await runOnEndpoint(rules, caught(model, ", maxTurns: 2"));
      assert.deepEqual(plain(two.run.result), { result: "Fixed." }, two.run.logs.join("\n"));
      assert.equal(questions(two.lines).length, 1);
    });
  });
}
