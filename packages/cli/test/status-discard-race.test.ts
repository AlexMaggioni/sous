// sous status, plain, of one run, with --tree and with --json, and sous stop, read each run's
// record once per line and pass it down, so a done helper that sous discard deletes between two
// reads never makes them throw. The hook deletes the helper's folder right after the command's Nth
// read of its record, for each N until the command reads it fewer times. A helper that waits is in
// stop-discard-waiting.test.ts, since sous stop writes its stop.

import assert from "node:assert/strict";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readRecord } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, world } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const HOOK = new URL("./helpers/discard-after-read.mjs", import.meta.url).href;

test("a helper discarded between two reads of its record never makes sous status or sous stop throw", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Moved.")], answer: "Done." },
    { system: "You are agent,", match: "^Moved\\.$", hold: "never-made", answer: "Reading the result." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to be done", () => recordOf(w, helper.id).status === "done");
  const folder = runOf(w, helper.id).dir;
  const kept = join(w.dir, "kept-helper");
  cpSync(folder, kept, { recursive: true });

  for (const command of [["status"], ["status", "--json"], ["status", helper.id], ["status", helper.id, "--json"], ["status", "--tree", id], ["status", "--tree", id, "--json"], ["stop", id]]) {
    for (let n = 1; ; n++) {
      rmSync(folder, { recursive: true, force: true });
      cpSync(kept, folder, { recursive: true });
      const env = { NODE_OPTIONS: `--import ${HOOK}`, SOUS_TEST_DISCARD_RUN: helper.id, SOUS_TEST_DISCARD_AFTER_READ: String(n) };
      const ran = await w.sousWith({ env }, ...command);
      assert.equal(ran.code, 0, `sous ${command.join(" ")}, the helper deleted after read ${n}:\n${ran.stdout}${ran.stderr}`);
      if (existsSync(folder)) break;
    }
  }
  assert.equal(readRecord(runOf(w, id))?.status, "stopped", "sous stop stopped the run");
});
