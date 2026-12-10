// sous status --tree <run> and sous wait <run> read the run's record once and pass it down, as sous
// status <run> does, so a run that sous discard deletes right after that read still shows as it
// was read. The hook in helpers/discard.ts deletes the run's folder right after the command's Nth
// read of its record, for each N until the command reads it fewer times.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readRecord } from "../src/store.js";
import { eachRead, keepRuns } from "./helpers/discard.js";
import { handoff, runOf, start, startCall, startedHelper, world, type World } from "./helpers/world.js";

/** A done run with a done helper, and how to put its folder back as it was. */
async function doneRun(t: { after(fn: () => void): void }): Promise<{ w: World; id: string; restore: () => void }> {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Moved\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  await startedHelper(w, id);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(readRecord(runOf(w, id))?.status, "done", "the kept copy is of a done run");
  return { w, id, restore: keepRuns(w, [id]) };
}

test("a run discarded right after sous status --tree read its record shows as it was read", async (t) => {
  const { w, id, restore } = await doneRun(t);
  await eachRead(w, id, ["status", "--tree", id], restore, (ran, n) => {
    assert.equal(ran.code, 0, `the run deleted after read ${n}:\n${ran.stdout}${ran.stderr}`);
    assert.ok(ran.stdout.startsWith(`${id}  ${"done".padEnd(11)}  `), `the run's line, the run deleted after read ${n}:\n${ran.stdout}`);
  });
});

test("a run discarded right after sous status --tree --json read its record shows as it was read", async (t) => {
  const { w, id, restore } = await doneRun(t);
  await eachRead(w, id, ["status", "--tree", id, "--json"], restore, (ran, n) => {
    assert.equal(ran.code, 0, `the run deleted after read ${n}:\n${ran.stdout}${ran.stderr}`);
    const [top] = JSON.parse(ran.stdout) as Array<{ id: string; status: string }>;
    assert.deepEqual([top?.id, top?.status], [id, "done"], `the run's object, the run deleted after read ${n}`);
  });
});

test("a run discarded right after sous wait --json read its record ends as it was read", async (t) => {
  const { w, id, restore } = await doneRun(t);
  await eachRead(w, id, ["wait", id, "--json"], restore, (ran, n) => {
    assert.equal(ran.code, 0, `the run deleted after read ${n}:\n${ran.stdout}${ran.stderr}`);
    assert.deepEqual(JSON.parse(ran.stdout), { id, status: "done", result: "Migrated." }, `the run deleted after read ${n}`);
  });
});
