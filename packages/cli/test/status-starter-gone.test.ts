// A helper whose starter's run is gone is a top run. Section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md says "Plain `sous status` already lists every run on
// the machine". sous never leaves a helper without its starter's run, since discard deletes the
// helpers before the run. Only deleting a run folder outside sous gets here, and sous status
// still lists the helper, as a run of its own.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { readRecord } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

test("sous status lists a helper whose starter's run is gone as a top run", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are migrator,", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  await w.until("the helper to be done", () => recordOf(w, helper.id).status === "done");

  const both = await w.sous("status");
  assert.equal(both.code, 0, both.stdout + both.stderr);
  assert.deepEqual(
    both.stdout
      .trimEnd()
      .split("\n")
      .map((line) => line.trim().split(/\s+/)[0]),
    [id, helper.id],
  );
  rmSync(runOf(w, id).dir, { recursive: true, force: true });
  assert.equal(readRecord(runOf(w, id)), undefined, "the starter's record is gone");
  assert.equal(recordOf(w, helper.id).parent?.run, id, "the helper still names its starter");

  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stdout + listed.stderr);
  const lines = listed.stdout.trimEnd().split("\n");
  assert.deepEqual(
    lines.map((line) => line.trim().split(/\s+/).slice(0, 2)),
    [[helper.id, "done"]],
  );
  assert.ok(!lines[0]!.startsWith(" "), "the helper is a top run, not under another");
});
