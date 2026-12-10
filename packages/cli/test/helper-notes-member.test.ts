// The count line of a helper's note counts only the member's own helpers, section 5.4 of
// docs/features/dynamic-workflows/DESIGN.md: "your helpers" are the ones this member started in
// this run. A helper another member of the run started is not in it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, helpersBy, recordOf, release, runOf, start, startCall, turnOn, workflowText, world } from "./helpers/world.js";

test("when two members of a run each start a helper, one member's note counts only its own", async (t) => {
  const w = world(t, [
    { system: "You are lead,", match: "^Split the work\\.$", calls: [startCall({ name: "a", prompt: "Part A." }), handoff("Start part B.", "reviewer")], answer: "Started a." },
    { system: "You are lead,", match: "^A's result\\.$", calls: [], answer: "Noted." },
    { system: "You are reviewer,", match: "^Start part B\\.$", calls: [startCall({ name: "b", prompt: "Part B." })], answer: "Started b." },
    { system: "You are a,", match: "^Part A\\.$", hold: "go-a", calls: [handoff("A's result.")], answer: "Done." },
    { system: "You are b,", match: "^Part B\\.$", hold: "never-made", answer: "Working." },
  ]);
  w.workflow("pair", workflowText(["start: lead", "team:", "  lead:", "    to: [reviewer]", "  reviewer:", "    to: [done]"], "Split the work."));
  const id = await start(w, "pair");
  await w.until("each member to start its helper, and each helper to read its task", () => {
    const helpers = recordOf(w, id).helpers ?? [];
    return helpers.length === 2 && helpers.every((helper) => readMessages(runOf(w, helper.id))[0]?.read === true);
  });
  await w.until("the reviewer to wait for its helper", () => readMembers(runOf(w, id)).reviewer?.waits === true);
  const ids = await helpersBy(w, id, 2);
  assert.deepEqual(
    recordOf(w, id).helpers!.map((helper) => [helper.name, helper.member]),
    [
      ["a", "lead"],
      ["b", "reviewer"],
    ],
  );

  release(w, "go-a");
  const turn = await turnOn(w, "A's result.", "lead");
  assert.deepEqual(turn.texts, [`The helper a, run ${ids.a}, is done. No helper of yours still works. The message below is from a.\n\n`, "A's result."], "b is the reviewer's helper, so the lead's count leaves it out");
});
