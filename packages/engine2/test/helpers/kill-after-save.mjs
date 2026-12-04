// Loaded with --import from NODE_OPTIONS, so a sous2 worker started with that variable loads it.
// In a worker only, it kills the worker with SIGKILL right after its Nth save of a run's
// members.json, N from SOUS2_TEST_KILL_AFTER_SAVE. The save is on disk and the run's lock still
// taken, as when a kill comes at that moment. Other processes load it and change nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";

const after = Number(process.env.SOUS2_TEST_KILL_AFTER_SAVE);
if (process.argv.includes("_worker") && after > 0) {
  const rename = fs.renameSync;
  let saves = 0;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (basename(String(to)) === "members.json" && ++saves === after) process.kill(process.pid, "SIGKILL");
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
