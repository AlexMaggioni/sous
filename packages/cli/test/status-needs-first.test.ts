// The order of plain sous status. The help line in section 5.9 of
// docs/features/dynamic-workflows/DESIGN.md says sous status lists "runs and helpers, what needs
// you first". A tree needs the person when any run in it does. Section 6 says "Needs you" counts,
// for a run with a parent, only the approvals that wait. So a tree whose helper waits for an
// approval comes before a newer run, with its helper under it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, REVIEW, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("sous status lists a tree whose helper waits for the person's approval before a newer run", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship the release\\.$", calls: [startCall({ name: "review" })], answer: "Started a review." },
    { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Draft: the change is safe.", "person")], answer: "Asked." },
    { system: "You are agent,", match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." },
  ]);
  w.workflow("review", REVIEW);
  const id = await start(w, "Ship the release.");
  const helper = await startedHelper(w, id);
  await w.until("the review to wait for the person's approval", () => recordOf(w, helper.id).status === "waiting");
  assert.deepEqual(
    readMessages(runOf(w, helper.id))
      .filter((m) => m.approval && !m.read)
      .map((m) => [m.from, m.text]),
    [["reviewer", "Draft: the change is safe."]],
    "the review's open question is an approval",
  );
  const hello = await start(w, "Say hello.");
  const ended = await w.sous("wait", hello);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(recordOf(w, id).status, "running", "the top run itself asks nothing");

  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stdout + listed.stderr);
  const lines = listed.stdout.trimEnd().split("\n");
  assert.deepEqual(
    lines.map((line) => line.trim().split(/\s+/).slice(0, 2)),
    [
      [id, "running"],
      [helper.id, "waiting"],
      [hello, "done"],
    ],
  );
  assert.ok(lines[1]!.startsWith("  "), "the helper is under its starter");
});
