// Loaded with --import from NODE_OPTIONS, so a worker started with that variable loads it. In a
// worker only, it kills the worker with SIGKILL right after a save of one of the run's files: the
// Nth save, N from SOUS_TEST_KILL_AFTER_SAVE, of the file SOUS_TEST_KILL_FILE names, state.json
// when left out. With SOUS_TEST_KILL_MATCH, a regular expression, only the saves whose text
// matches it count, and N is 1 when left out. The save is on disk and the run's lock still taken,
// as when a kill comes at that moment. Other processes, such as the fake programs, load it and
// change nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const match = process.env.SOUS_TEST_KILL_MATCH ? new RegExp(process.env.SOUS_TEST_KILL_MATCH) : undefined;
const after = Number(process.env.SOUS_TEST_KILL_AFTER_SAVE || (match ? 1 : 0));
const file = process.env.SOUS_TEST_KILL_FILE || "state.json";
if (process.argv.some((arg) => /worker-entry\.[jt]s$/.test(arg)) && after > 0) {
  const rename = fs.renameSync;
  let saves = 0;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (basename(String(to)) !== file) return;
    if (match && !match.test(fs.readFileSync(to, "utf8"))) return;
    if (++saves === after) process.kill(process.pid, "SIGKILL");
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
