// A process that wants a run's lock takes only a missing lock (ENOENT) as one let go, and tries
// again at once. Any other error in reading the lock throws, such as ENOTDIR for a link whose
// target runs through a file, since trying again would never end. A link to nothing still reads as
// missing.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../src/home.js";
import { runPaths } from "../src/store.js";

const HOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "helpers/lock-holder.ts");
const TSX = import.meta.resolve("tsx");

test("taking a run's lock that links to a path below a file throws ENOTDIR at once", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = "20261210-120000-link";
  const run = runPaths(homePaths(dir), id);
  mkdirSync(run.dir, { recursive: true });
  writeFileSync(join(dir, "a-file"), "");
  symlinkSync(join(dir, "a-file", "lock"), run.lock);

  // The holder takes the lock in a process of its own, so a wait that never ends cannot hold up
  // the tests. Had it taken the lock, it would print "holding" and let go at once, since `dir` is
  // there.
  const taken = spawnSync(process.execPath, ["--import", TSX, HOLDER, dir, id, "until", dir], { encoding: "utf8", timeout: 15_000 });
  assert.deepEqual([taken.signal, taken.status, taken.stdout], [null, 1, ""], taken.stderr);
  assert.match(taken.stderr, /ENOTDIR/);
});
