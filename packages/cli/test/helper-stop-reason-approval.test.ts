// The reason a stop writes for a helper that waits for the person's approval, section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md and its State: "A run whose question waits for the
// person still gets 'Stopped while it waited for the person.'" An approval stays with the person,
// so a helper that waits for one waited for the person, not for its starter.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, REVIEW, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("a helper stopped while it waited for the person's approval says it waited for the person", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship the release\\.$", calls: [startCall({ name: "review" })], answer: "Started a review." },
    { system: "You are agent,", match: "^The helper review was stopped before it sent a result\\.$", calls: [handoff("Stopped the review.")], answer: "Done." },
    { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Draft: the change is safe.", "person")], answer: "Asked." },
  ]);
  w.workflow("review", REVIEW);
  const id = await start(w, "Ship the release.");
  const helper = await startedHelper(w, id);
  await w.until("the review to wait for the person's approval", () => recordOf(w, helper.id).status === "waiting");
  const asks = readMessages(runOf(w, helper.id)).filter((m) => m.to === "person" && !m.read);
  assert.deepEqual(asks.map((m) => [m.text, m.approval]), [["Draft: the change is safe.", true]], "the review waits for an approval");

  const stopped = await w.sous("stop", helper.id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(recordOf(w, helper.id).reason, "Stopped while it waited for the person.");
});
