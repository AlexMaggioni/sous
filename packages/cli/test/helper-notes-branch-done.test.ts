// The branch sentence of a helper's note, section 5.4 of docs/features/dynamic-workflows/DESIGN.md,
// and its State: "The branch sentence comes only for a done helper in a worktree of its own." A
// helper in a worktree of its own that failed, or was stopped, gets its note with no branch.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, turnOn, world } from "./helpers/world.js";

const STOPPED = "The helper p-tree was stopped before it sent a result.";

test("a helper in a worktree of its own that failed gets its note with no branch sentence", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Survey the parser\\.$", calls: [startCall({ name: "p-tree", prompt: "Survey the new parser.", place: "worktree" })], answer: "Started p-tree." },
    { system: "You are agent,", match: "^The helper p-tree failed: ", calls: [handoff("p-tree failed.")], answer: "Done." },
    { system: "You are p-tree,", fail: "The model is overloaded." },
  ]);
  const id = await start(w, "Survey the parser.");
  const helper = await startedHelper(w, id);
  await w.until("p-tree to fail", () => recordOf(w, helper.id).status === "failed");
  const tree = recordOf(w, helper.id);
  assert.equal(tree.branch, `sous/${tree.id}`, "p-tree worked on a branch of its own");
  const failure = `The helper p-tree failed: ${tree.reason}`;

  const turn = await turnOn(w, failure);
  assert.deepEqual(turn.texts, [`The helper p-tree, run ${helper.id}, failed. No helper of yours still works. The message below is from p-tree.\n\n`, failure]);
});

test("a helper in a worktree of its own that was stopped gets its note with no branch sentence", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Survey the parser\\.$", calls: [startCall({ name: "p-tree", prompt: "Survey the new parser.", place: "worktree" })], answer: "Started p-tree." },
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [handoff("p-tree stopped.")], answer: "Done." },
    { system: "You are p-tree,", hold: "never-made", answer: "Surveying." },
  ]);
  const id = await start(w, "Survey the parser.");
  const helper = await startedHelper(w, id);
  await w.until("p-tree to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent to wait for p-tree", () => readMembers(runOf(w, id)).agent?.waits === true);

  const stopped = await w.sous("stop", helper.id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const tree = recordOf(w, helper.id);
  assert.equal(tree.branch, `sous/${tree.id}`, "p-tree worked on a branch of its own");
  const turn = await turnOn(w, STOPPED);
  assert.deepEqual(turn.texts, [
    `The helper p-tree, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. No helper of yours still works. The message below is from p-tree.\n\n`,
    STOPPED,
  ]);
});
