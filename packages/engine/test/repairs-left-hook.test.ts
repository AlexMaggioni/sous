// A turn sent when maxRepairs has no refused stop left gets no stop hook: its program would refuse
// a stop the step can no longer count. So a silent turn at repairs left 0 fails the step with
// NO_REPORT, with no refused stop and no status question. This holds for each later turn of a
// step with until "done" and of one with until "turn", where the turns before used the repairs.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { WORDS } from "../src/protocol/words.js";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { PROGRAMS, runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const report = (args: object) => ({ tool: "report", args });
const HOOK = "You have not reported";

/** The first turn stops silent, the hook refuses it, and the turn then reports `first`. The next turn stays silent, and a hook there would get a done report. */
const rules = (first: object) => [
  { match: HOOK, times: 1, calls: [report(first)], answer: "Reported." },
  { match: HOOK, calls: [report({ status: "done", result: { ok: true } })], answer: "Reported again." },
  { match: "Continue the task", calls: [], answer: "Went on." },
  { match: "Check add", calls: [], answer: "Looked." },
];

/** The step with maxRepairs 1 and this until, caught, so the script gives its value or its error. */
const script = (model: string, until: string) =>
  scriptOf(`try { return { value: await agent('Check add.', { label: 'check', model: '${model}', until: '${until}', maxRepairs: 1, schema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } } }) } } catch (error) { return { code: error.code, message: error.message } }`);

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { value?: unknown; code?: string; message?: string };

for (const [program, model] of PROGRAMS) {
  describe(`a turn at repairs left 0, on ${program}`, () => {
    for (const [until, first] of [
      ["done", { status: "working", message: "Still checking." }],
      ["turn", { status: "question", message: "Which file?" }],
    ] as const) {
      it(`with until "${until}", gets no stop hook, and its silent turn fails with NO_REPORT`, async () => {
        const { run, lines } = await runOnEndpoint(rules(first), script(model, until), { confirm: async () => "Use calc.js." });

        const result = plain(run.result);
        assert.equal(result.code, WorkflowErrorCode.NO_REPORT, run.logs.join("\n"));
        assert.match(result.message ?? "", /maxRepairs \(1\)/);
        assert.deepEqual(
          lines.map((line) => line.prompt.split("\n").at(-1)?.slice(0, HOOK.length)),
          ["Check add.", HOOK, CONTINUE_PROMPT],
          "the first turn, its refused stop, and the later turn, with no refused stop after it",
        );
        assert.equal(lines.filter((line) => line.prompt === WORDS.statusQuestion).length, 0, "no status question");
      });
    }
  });
}
