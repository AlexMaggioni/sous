// The count line of a helper's note leaves an approval out. Section 5.4 of
// docs/features/dynamic-workflows/DESIGN.md says "A helper whose question waits for this member
// adds `migrator waits for your answer.` to the count", with the helper's name in place of
// migrator. An approval waits for the person, so a helper whose only open question is an approval
// works, and waits for no answer of the member's. Here the approval came before a question the
// member answered, so it is older than the last question sous sent the member.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, helpersBy, recordOf, release, runOf, sousAs, start, startCall, turnWith, workflowText, world } from "./helpers/world.js";

/** A workflow whose reviewer hands its draft to the person on a route that needs approval, and whose checker the person can tell. */
const REVIEW_THEN_CHECKER = workflowText(["start: reviewer", "team:", "  reviewer:", "    to:", "      person: { approval: true }", "      checker: {}", "  checker:", "    to: [done]"], "Review the change.");

test("a helper whose only open question is an approval is not counted as waiting for the member's answer", async (t) => {
  const w = world(t, [
    {
      system: "You are agent,",
      match: "^Ship the release\\.$",
      calls: [startCall({ name: "review" }), startCall({ name: "migrator", prompt: "Move the tables." })],
      answer: "Started two.",
    },
    { system: "You are agent,", match: "^Which tests\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are agent,", match: "^The tables moved\\.$", calls: [handoff("Shipped.")], answer: "Done." },
    { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Draft: the change is safe.", "person")], answer: "Asked." },
    { system: "You are checker,", match: "^Check the tests\\.$", calls: [handoff("Which tests?", "person")], answer: "Asked." },
    { system: "You are checker,", match: "^The unit tests\\.$", hold: "never-made", answer: "Checking." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "go-migrator", calls: [handoff("The tables moved.")], answer: "Done." },
  ]);
  w.workflow("review", REVIEW_THEN_CHECKER);
  const id = await start(w, "Ship the release.");
  const ids = await helpersBy(w, id, 2);
  const review = runOf(w, ids.review!);
  await w.until("the review to wait for the person's approval", () => readMessages(review).some((m) => m.approval && !m.read));

  // The person sets the checker to work. Its question goes to the agent, which answers it.
  const set = await w.sous("tell", ids.review!, "checker", "Check the tests.");
  assert.equal(set.code, 0, set.stdout + set.stderr);
  await turnWith(w, "Which tests?");
  const answered = await sousAs(w, "agent", id, "tell", ids.review!, "checker", "The unit tests.");
  assert.equal(answered.code, 0, answered.stdout + answered.stderr);
  const open = readMessages(review).filter((m) => m.to === "person" && !m.read);
  assert.deepEqual(open.map((m) => [m.from, m.text, m.approval]), [["reviewer", "Draft: the change is safe.", true]], "only the approval is open");
  const asked = recordOf(w, id).helpers!.find((helper) => helper.name === "review")!.asked!;
  assert.ok(open[0]!.seq < asked, "the approval is older than the question sous sent the agent");

  release(w, "go-migrator");
  const turn = await turnWith(w, "The tables moved.");
  assert.deepEqual(turn.texts, [
    `The helper migrator, run ${ids.migrator}, is done. 1 of your 2 helpers still works: review. The message below is from migrator.\n\n`,
    "The tables moved.",
  ]);
});
