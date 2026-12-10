// sous status, plain, of one run, with --tree and with --json, and sous stop, read each run's
// record once per line and pass it down, so a done helper that sous discard deletes between two
// reads never makes them throw. The hook in helpers/discard.ts deletes the helper's folder right
// after the command's Nth read of its record, for each N until the command reads it fewer times. A
// helper that waits is in stop-discard-waiting.test.ts, since sous stop writes its stop.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readRecord } from "../src/store.js";
import { eachRead, keepRuns } from "./helpers/discard.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, turnWith, world } from "./helpers/world.js";

test("a helper discarded between two reads of its record never makes sous status or sous stop throw", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
    { system: "You are agent,", match: "^Moved\\.$", hold: "never-made", answer: "Reading the result." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await turnWith(w, "Moved.");
  assert.equal(recordOf(w, helper.id).status, "done", "the kept copy is of a done helper");
  const restore = keepRuns(w, [helper.id]);
  for (const command of [["status"], ["status", "--json"], ["status", helper.id], ["status", helper.id, "--json"], ["status", "--tree", id], ["status", "--tree", id, "--json"], ["stop", id]]) {
    await eachRead(w, helper.id, command, restore, (ran, n) => assert.equal(ran.code, 0, `sous ${command.join(" ")}, the helper deleted after read ${n}:\n${ran.stdout}${ran.stderr}`));
  }
  assert.equal(readRecord(runOf(w, id))?.status, "stopped", "sous stop stopped the run");
});
