// A Codex goal whose turn holds an accepted done report while the goal stays active. The step's
// protocol tells the adapter at each goal turn's turn/completed whether that turn reported done.
// When it did, the adapter pauses the goal with thread/goal/set and the step ends completed with
// that turn's answer. A turn that started before the pause landed is interrupted. A turn that did
// not report done lets the goal go on, as before. Each case runs on the fake codex in test/fakes.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createHarness } from "../src/index.js";
import type { Step } from "../src/index.js";
import { caseRoot, fakeCase } from "./helpers/fake-case.js";
import { closedUrl, TOKEN } from "./helpers/fake-calls.js";

const ROOT = caseRoot("codex-goal-report");
const OBJECTIVE = "every test in test/ passes";
const MET = "The goal is met: every test in test/ passes.";
const FIRST = "Working on the goal, model turn 1.";

interface Line {
  goal?: { turn: number; of: number };
  goalStatus?: string | null;
}

type Protocol = NonNullable<Step["protocol"]>;

/**
 * Runs a three-turn goal on these rule fields. `done` answers the adapter's question for the nth
 * turn it asks about, from 1. Gives the answer, the goal turns the fake played, the statuses the
 * client set, and the turn ids the adapter asked about.
 */
async function runGoal(fields: object, done: (nth: number) => boolean) {
  const c = fakeCase(ROOT, "codex", [{ match: "^/goal ", goal: 3, answer: MET, ...fields }]);
  const asked: string[] = [];
  const reportedDone = (turnId: string) => {
    asked.push(turnId);
    return done(asked.length);
  };
  const protocol = { url: await closedUrl(), token: TOKEN.slice("Bearer ".length), instructions: "You work as one step of a sous run.", reportedDone } as Protocol;
  const answer = await createHarness("codex", c.options).run(c.step({ prompt: `/goal ${OBJECTIVE}`, protocol }), {});
  const lines = c.lines() as unknown as Line[];
  return {
    answer,
    turns: lines.flatMap((line) => (line.goal ? [line.goal.turn] : [])),
    statuses: lines.flatMap((line) => (line.goalStatus !== undefined ? [line.goalStatus] : [])),
    asked,
  };
}

describe("a Codex goal turn that reported done", () => {
  test("pauses the goal, and the step ends completed with that turn's answer before the next turn starts", async () => {
    // The fake waits between turns until the goal is no longer active, so the pause lands first.
    const { answer, turns, statuses, asked } = await runGoal({ goalGap: 5000 }, () => true);
    assert.equal(answer.text, FIRST);
    assert.deepEqual(turns, [1], "no goal turn ran after the one that reported done");
    assert.deepEqual(statuses, ["paused"]);
    assert.equal(asked.length, 1);
  });

  test("interrupts a goal turn that started before the pause landed, and the step still ends completed", async () => {
    // The fake starts the next turn at once, and that turn waits for an interrupt.
    const { answer, turns, statuses } = await runGoal({ turnDelayMs: 5000 }, (nth) => nth === 1);
    assert.equal(answer.text, FIRST, "the answer is the text of the turn that reported done");
    assert.deepEqual(turns, [1, 2], "the turn that had started was the last");
    assert.deepEqual(statuses, ["paused"]);
  });
});

describe("a Codex goal turn that did not report done", () => {
  test("lets the goal run its turns until Codex marks it met, and nothing pauses it", async () => {
    const { answer, turns, statuses, asked } = await runGoal({}, () => false);
    assert.equal(answer.text, MET);
    assert.deepEqual(turns, [1, 2, 3]);
    assert.deepEqual(statuses, []);
    assert.equal(asked.length, 2, "the adapter asked about each turn that ended with the goal active");
    assert.equal(new Set(asked).size, 2, "each turn has its own id");
  });
});
