// A helper's brief reads as sent by the member that started the helper, in sous status and sous
// log, as the page heads it (section 5.7 of docs/features/dynamic-workflows/DESIGN.md). sous stores
// the brief as from the person, with no by, so the helper's first turn reads it as its task.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("a helper's brief reads as from its starter in sous status and sous log", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = (await startedHelper(w, id)).id;
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const [brief] = readMessages(runOf(w, helper));
  assert.deepEqual([brief?.from, brief?.by, brief?.brief], ["person", undefined, true], "sous stores the brief as from the person, with no by");

  const status = await w.sous("status", helper);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  assert.match(status.stdout, /\n#1 agent -> migrator: Move the tables\.\n/);
  const log = await w.sous("log", helper);
  assert.equal(log.code, 0, log.stdout + log.stderr);
  assert.match(log.stdout, /^-- #1 agent -> migrator {2}/);
  assert.match((await w.sous("log", id)).stdout, /^-- #1 person -> agent {2}/, "the person's brief of the top run still reads person");
});
