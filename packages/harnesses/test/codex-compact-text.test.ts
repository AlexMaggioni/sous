// A Codex turn's text when a contextCompaction item completes. Codex compacts on its own in the
// middle of a long turn, and then the agent's own text stays the answer, whichever item came
// first. A compaction gives a turn no text and puts none in the history, since the agent never
// said it. Only a /compact step answers "Context compacted", which codex-goal.test.ts checks.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { newTally, tallyNotification } from "../src/codex/protocol.js";
import type { HistoryEntry } from "../src/index.js";

const IDS = { threadId: "thread-1", turnId: "turn-1" };
const AGENT = "The fix is in parse.ts.";
const message = { type: "agentMessage", id: "m1", text: AGENT, phase: null };
const compaction = { type: "contextCompaction", id: "c1" };

/** Plays the completed items of one turn, and gives the turn's text and its history. */
function play(items: object[]) {
  const tally = newTally();
  const history: Array<Omit<HistoryEntry, "at">> = [];
  for (const item of items) tallyNotification("item/completed", { ...IDS, item }, tally, IDS, (entry) => history.push(entry), {});
  return { text: tally.text, history };
}

describe("a contextCompaction item in a Codex turn", () => {
  test("after the agent's message keeps the agent's text as the answer", () => {
    assert.equal(play([message, compaction]).text, AGENT);
  });

  test("before the agent's message leaves the agent's text as the answer", () => {
    assert.equal(play([compaction, message]).text, AGENT);
  });

  test("alone gives the turn no text and puts no agent text in the history", () => {
    const { text, history } = play([compaction]);
    assert.equal(text, "");
    assert.deepEqual(history, []);
  });
});
