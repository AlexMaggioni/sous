// How the pause that a goal turn's done report starts ends the step. The step ends only once no
// goal turn runs: a turn Codex started before the pause landed is interrupted and has ended, also
// when the pause's reply comes before that turn's turn/started. A pause that fails interrupts the
// goal's next turn, as a stop does, and the result says so. The answer is the text of the last turn
// that reported done. Each case runs on the fake codex in test/fakes.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { closedUrl, TOKEN } from "./helpers/fake-calls.js";

const ROOT = caseRoot("codex-goal-pause");
const FIRST = "Working on the goal, model turn 1.";
const SECOND = "Working on the goal, model turn 2.";

interface Line {
  goal?: { turn: number; of: number };
  goalTurnEnded?: { turn: number; status: string };
  goalStatus?: string | null;
  goalStatusRefused?: string;
}

type Protocol = NonNullable<Step["protocol"]>;

/**
 * Runs a three-turn goal on these rule fields. `done` answers the adapter's question for the nth
 * turn it asks about, from 1. Gives the answer and the fake's log as it stood when the step ended.
 */
async function runGoal(fields: object, done: (nth: number) => boolean) {
  const c = fakeCase(ROOT, "codex", [{ match: "^/goal ", goal: 3, answer: "The goal is met.", ...fields }]);
  let asked = 0;
  const reportedDone = () => done(++asked);
  const protocol = { url: await closedUrl(), token: TOKEN.slice("Bearer ".length), instructions: "You work as one step of a sous run.", reportedDone } as Protocol;
  const answer = await createHarness("codex", c.options).run(c.step({ prompt: "/goal every test in test/ passes", protocol }), {});
  const lines = c.lines() as unknown as Line[];
  return {
    answer,
    turns: lines.flatMap((line) => (line.goal ? [line.goal.turn] : [])),
    ended: lines.flatMap((line) => (line.goalTurnEnded ? [line.goalTurnEnded] : [])),
    statuses: lines.flatMap((line) => (line.goalStatus !== undefined ? [line.goalStatus] : [])),
    refused: lines.flatMap((line) => (line.goalStatusRefused ? [line.goalStatusRefused] : [])),
  };
}

describe("a goal turn that started before the pause landed", () => {
  test("ends, interrupted, before the step does, also when the pause's reply comes before its turn/started", async () => {
    // Turn 2 runs at once, but its turn/started goes out 300 ms later, after the pause's reply.
    const { answer, turns, ended, statuses } = await runGoal({ startDelayMs: 300, turnDelayMs: 5000 }, (nth) => nth === 1);
    assert.equal(answer.text, FIRST);
    assert.deepEqual(turns, [1, 2]);
    assert.deepEqual(ended, [
      { turn: 1, status: "completed" },
      { turn: 2, status: "interrupted" },
    ], "the step ended once the turn that ran after the pause had ended");
    assert.deepEqual(statuses, ["paused"]);
  });

  test("gives the answer of that turn when its report is the done report that counts", async () => {
    // Turn 2 answers even after the interrupt, and its report is done too.
    const { answer, ended } = await runGoal({ turnDelayMs: 5000, lateInterrupt: true }, () => true);
    assert.equal(answer.text, SECOND, "the text of the last turn that reported done");
    assert.deepEqual(ended.map((turn) => turn.turn), [1, 2]);
  });
});

describe("a pause that Codex refuses", () => {
  test("interrupts the goal's next turn, as a stop does, and the result says the pause failed", async () => {
    const { answer, turns, ended, refused } = await runGoal({ pauseFails: true, turnDelayMs: 5000 }, (nth) => nth === 1);
    assert.deepEqual(refused, ["paused"]);
    assert.equal(answer.text, FIRST);
    assert.deepEqual(turns, [1, 2]);
    assert.deepEqual(ended, [
      { turn: 1, status: "completed" },
      { turn: 2, status: "interrupted" },
    ], "the goal's next turn was interrupted, which pauses the goal");
    assert.ok(answer.notes?.some((note) => /could not pause the goal/.test(note) && /The goal could not be updated\./.test(note)), `a note says so: ${JSON.stringify(answer.notes)}`);
  });
});
