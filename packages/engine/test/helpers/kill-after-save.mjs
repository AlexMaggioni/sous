// Loaded with --import from NODE_OPTIONS, so a worker started with that variable loads it. In a
// worker only, it kills the worker with SIGKILL right after a save of one of the run's files: the
// Nth save, N from SOUS_TEST_KILL_AFTER_SAVE, of the file SOUS_TEST_KILL_FILE names, state.json
// when left out. With SOUS_TEST_KILL_MATCH, a regular expression, only the saves whose text
// matches it count, and N is 1 when left out. The save is on disk and the run's lock still taken,
// as when a kill comes at that moment. With SOUS_TEST_KILL_BEFORE=1, the kill comes right before
// that save instead, so the file still holds what it held. With SOUS_TEST_KILL_SIGNAL=SIGSTOP,
// the worker stops at that moment instead of dying, and goes on at a SIGCONT. With
// SOUS_TEST_KILL_GROUP=1, the signal goes to the worker's whole process group, so the agent
// programs it started die with it. Other processes, such as the fake programs, load it and change
// nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const match = process.env.SOUS_TEST_KILL_MATCH ? new RegExp(process.env.SOUS_TEST_KILL_MATCH) : undefined;
const after = Number(process.env.SOUS_TEST_KILL_AFTER_SAVE || (match ? 1 : 0));
const file = process.env.SOUS_TEST_KILL_FILE || "state.json";
const before = process.env.SOUS_TEST_KILL_BEFORE === "1";
const signal = process.env.SOUS_TEST_KILL_SIGNAL || "SIGKILL";
// The worker leads its own process group (runs.ts), so -pid names the group.
const target = process.env.SOUS_TEST_KILL_GROUP === "1" ? -process.pid : process.pid;
if (process.argv.some((arg) => /worker-entry\.[jt]s$/.test(arg)) && after > 0) {
  const rename = fs.renameSync;
  let saves = 0;
  fs.renameSync = (from, to) => {
    // The text to save is in `from` until the rename, and in `to` after it.
    const counts = basename(String(to)) === file && (!match || match.test(fs.readFileSync(from, "utf8")));
    if (counts && before && ++saves === after) process.kill(target, signal);
    rename(from, to);
    if (counts && !before && ++saves === after) process.kill(target, signal);
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
