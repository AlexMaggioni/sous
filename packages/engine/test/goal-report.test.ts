// A Codex goal step on the protocol ends on a goal turn's accepted done report: sous pauses the
// goal, as a stop does. A goal turn that was already running when the pause landed is the last
// one, and sous sends no turn of its own after the goal. A goal turn whose report is working lets
// the goal go on until Codex marks it met.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CONTINUE_PROMPT } from "../src/turns/status.js";
import { runOnEndpoint, scriptOf } from "./helpers/protocol-steps.js";

const report = (args: object) => ({ tool: "report", args });
const SCRIPT = scriptOf(`return await agent('/goal every test in test/ passes', { label: 'goal', model: 'codex/gpt-6.1-sol' })`);

/** The goal turns the fake played and the goal statuses sous set, from the whole fake log, which
 *  the run's place named in FAKE_LOG. */
function goalOf() {
  const read = readFileSync(process.env.FAKE_LOG!, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { goal?: { turn: number }; goalStatus?: string | null });
  return { turns: read.flatMap((line) => (line.goal ? [line.goal.turn] : [])), statuses: read.flatMap((line) => (line.goalStatus !== undefined ? [line.goalStatus] : [])) };
}

describe("a Codex goal turn with an accepted done report", () => {
  it("pauses the goal and ends the step done, with the turn that was running at the pause as the last", async () => {
    // The next goal turn starts at once and waits, so the pause finds it running.
    const rules = [{ match: "^/goal ", goal: 4, turnDelayMs: 5000, turnCalls: { "1": [report({ status: "done", result: "every test passes" })] }, answer: "Met." }];
    const { run, journal, lines } = await runOnEndpoint(rules, SCRIPT);

    assert.equal(run.result, "every test passes", run.logs.join("\n"));
    const { turns, statuses } = goalOf();
    assert.deepEqual(turns, [1, 2], "the turn running when the pause came was the last");
    assert.deepEqual(statuses, ["paused"]);
    assert.deepEqual(lines.map((line) => line.prompt), ["/goal every test in test/ passes"], "sous sent no turn after the goal, such as " + CONTINUE_PROMPT);
    assert.deepEqual(
      journal.flatMap((row) => row.toolCalls ?? []).map((call) => [call.args, call.reply.accepted]),
      [[{ status: "done", result: "every test passes" }, true]],
    );
  });
});

describe("a Codex goal turn with a working report", () => {
  it("lets the goal go on until Codex marks it met, and nothing pauses it", async () => {
    const turnCalls = { "1": [report({ status: "working", message: "Two tests still fail." })], "3": [report({ status: "done", result: "every test passes" })] };
    const rules = [{ match: "^/goal ", goal: 3, turnCalls, answer: "Met." }];
    const { run } = await runOnEndpoint(rules, SCRIPT);

    assert.equal(run.result, "every test passes", run.logs.join("\n"));
    assert.deepEqual(goalOf(), { turns: [1, 2, 3], statuses: [] });
  });
});
