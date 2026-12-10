// sous discard may delete a run at any moment once it no longer runs. A record, a thread or the
// members' state that is gone by the time store.ts reads it reads as none, as for a run that was
// never there, even when an earlier check found the file.

import assert from "node:assert/strict";
import fs, { mkdtempSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages, readRecord, readThread, runPaths } from "../src/store.js";

test("a record, a thread or the members' state deleted after the check that it is there reads as none", (t) => {
  const runs = mkdtempSync(join(tmpdir(), "store-gone-"));
  t.after(() => rmSync(runs, { recursive: true, force: true }));
  const run = runPaths({ runs }, "gone");
  // The check finds each file, as it did before sous discard deleted them.
  const real = fs.existsSync;
  fs.existsSync = (path) => [run.record, run.messages, run.members].includes(String(path)) || real(path);
  syncBuiltinESMExports();
  t.after(() => {
    fs.existsSync = real;
    syncBuiltinESMExports();
  });

  assert.equal(readRecord(run), undefined);
  assert.deepEqual(readMessages(run), []);
  assert.deepEqual(readThread(run), []);
  assert.deepEqual(readMembers(run), {});
});
