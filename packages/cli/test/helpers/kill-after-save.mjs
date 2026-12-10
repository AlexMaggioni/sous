// Loaded with --import from NODE_OPTIONS, so a sous worker started with that variable loads it.
// In a worker only, it kills the worker with SIGKILL right after its Nth save of a run's file, N
// from SOUS_TEST_KILL_AFTER_SAVE. The file is members.json, or the name SOUS_TEST_KILL_FILE gives,
// such as run.json. With SOUS_TEST_KILL_RUN set, only the worker of that run counts, so the workers
// of other runs that inherit the variables, such as a helper's, go on. The save is on disk and the
// run's lock still taken, as when a kill comes at that moment. Other processes load it and change
// nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const after = Number(process.env.SOUS_TEST_KILL_AFTER_SAVE);
const file = process.env.SOUS_TEST_KILL_FILE || "members.json";
const only = process.env.SOUS_TEST_KILL_RUN;
if (process.argv.includes("_worker") && after > 0 && (!only || process.argv.includes(only))) {
  const rename = fs.renameSync;
  let saves = 0;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (basename(String(to)) === file && ++saves === after) process.kill(process.pid, "SIGKILL");
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
