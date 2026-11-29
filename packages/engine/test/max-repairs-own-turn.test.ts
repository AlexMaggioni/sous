// One call can take more refused stops than its turn: Claude Code starts a turn of its own when a
// background subagent finishes, and the stop hook refuses a stop in that turn too (StepResult's
// refusedStops, at most 1 + ownTurns). A step whose maxRepairs is 1 goes past it in that one call,
// though the call reports in the end, and fails with NO_REPORT and the message that says it went
// past its maxRepairs. With until "turn" the call drops its report for the silent value with its
// count. Codex starts no turn of its own, so this runs on the fake Claude Code alone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WorkflowErrorCode } from "../src/errors.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const SCHEMA = { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } };
const PAST = 'step "check" went past its maxRepairs (1): its turns took 2 refused stops and status questions to report.';

/**
 * The work turn ends with no report, and its stop is refused. The turn that refusal sends on starts
 * a background subagent and tries to stop again, which passes, since the hook refuses once per turn
 * of the program. The subagent's end starts the program's own turn, whose stop is refused too, and
 * the turn that second refusal sends on gets the report.
 */
const RULES = [
  { match: "Check add", calls: [], answer: "Thinking it over." },
  {
    match: "You have not reported",
    times: 1,
    calls: [],
    answer: "Started a helper.",
    subagent: { type: "general-purpose", description: "Read calc.js", text: "Sub done.", background: true, delayMs: 50, ownTurn: { answer: "The subagent finished." } },
  },
  { match: "You have not reported", calls: [{ tool: "report", args: { status: "done", result: { ok: true } } }], answer: "Reported." },
];

/** The step with this until and maxRepairs, caught, so the script gives its value or its error. */
const script = (until: string, maxRepairs: number) =>
  scriptOf(`try { return { value: await agent('Check add.', { label: 'check', model: 'claude/haiku', ${until}maxRepairs: ${maxRepairs}, schema: ${JSON.stringify(SCHEMA)} }) } } catch (error) { return { code: error.code, message: error.message } }`);

/** The script's value as a plain object of this realm, since the script makes it in its own. */
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as { value?: unknown; code?: string; message?: string };

describe("two refused stops in one call, on claude", () => {
  for (const [title, until] of [
    ['with until "turn"', "until: 'turn', "],
    ["running until done", ""],
  ] as const) {
    it(`${title}, go past maxRepairs 1 and fail with NO_REPORT though the call reports`, async () => {
      const { run, journal } = await runOnEndpoint(RULES, script(until, 1));

      assert.deepEqual(plain(run.result), { code: WorkflowErrorCode.NO_REPORT, message: PAST }, run.logs.join("\n"));
      assert.deepEqual(journal.map((row) => row.recoveries?.refusedStops), [2], "one call, with both refused stops");
    });

    it(`${title}, stay within maxRepairs 2 and give the result`, async () => {
      const { run } = await runOnEndpoint(RULES, script(until, 2));

      assert.deepEqual(plain(run.result), { value: { ok: true } }, run.logs.join("\n"));
    });
  }
});
