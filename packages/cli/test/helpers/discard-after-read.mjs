// Loaded with --import from NODE_OPTIONS, so a sous command started with that variable loads it.
// Outside a worker, it deletes the folder of the run SOUS_TEST_DISCARD_RUN names right after the
// command's Nth read of that run's run.json, N from SOUS_TEST_DISCARD_AFTER_READ, as when sous
// discard deletes the run at that moment. A worker loads it and changes nothing.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname } from "node:path";

const after = Number(process.env.SOUS_TEST_DISCARD_AFTER_READ);
const id = process.env.SOUS_TEST_DISCARD_RUN;
if (!process.argv.includes("_worker") && after > 0 && id) {
  const read = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = (...args) => {
    const text = read(...args);
    const path = String(args[0]);
    if (basename(path) === "run.json" && basename(dirname(path)) === id && ++reads === after) fs.rmSync(dirname(path), { recursive: true, force: true });
    return text;
  };
  // The named imports of node:fs in store.ts follow its exports once they are synced.
  syncBuiltinESMExports();
}
