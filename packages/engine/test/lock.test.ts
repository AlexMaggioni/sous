// A run's files are written by more than one process: the worker, and the run functions that
// tell, approve, stop and resume. Every change goes through a lock, so none undoes another's.
//
// A process that wants a lock takes only a missing lock (ENOENT) as one let go, and tries again at
// once. Any other error in reading the lock throws, such as ENOTDIR for a link whose target runs
// through a file, since trying again would never end.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { alive, lockFile, locked, newRunId } from "../src/lock.js";
import { lockOf, readCount } from "./helpers/count.js";

const HELPERS = resolve(dirname(fileURLToPath(import.meta.url)), "helpers");
const TSX = import.meta.resolve("tsx");

function newDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("changes from several processes at once all land", async (t) => {
  const dir = newDir(t);
  const processes = 4;
  const times = 300;
  const startAt = Date.now() + 1500;
  const codes = await Promise.all(
    Array.from({ length: processes }, () => {
      const child = spawn(process.execPath, ["--import", TSX, join(HELPERS, "bump.ts"), dir, String(startAt), String(times)], { stdio: ["ignore", "inherit", "inherit"] });
      return new Promise<number | null>((done) => child.on("close", done));
    }),
  );
  assert.deepEqual(codes, Array(processes).fill(0));
  assert.equal(readCount(dir), processes * times);
});

test("a change under a lock whose folder is gone throws, and makes no folder", (t) => {
  const dir = newDir(t);
  const gone = join(dir, "20261203-120000-gone");
  assert.throws(() => locked(join(gone, "lock"), "the run", () => "changed"), /ENOENT/);
  assert.equal(existsSync(gone), false, "a discarded run's folder does not come back");
});

test("lockFile makes the lock's folder when it is missing, and lets go of the lock after", (t) => {
  const dir = newDir(t);
  const lock = join(dir, "state", "list.lock");
  assert.equal(lockFile(lock, "the list", () => "changed"), "changed");
  assert.equal(existsSync(join(dir, "state")), true);
  assert.equal(existsSync(lock), false);
});

test("a change inside a change of the same process on the same lock runs at once", (t) => {
  const dir = newDir(t);
  assert.equal(locked(lockOf(dir), "the count", () => locked(lockOf(dir), "the count", () => "inner")), "inner");
  assert.equal(existsSync(lockOf(dir)), false);
});

test("a change that throws lets go of the lock", (t) => {
  const dir = newDir(t);
  assert.throws(() => locked(lockOf(dir), "the count", () => { throw new Error("The change failed."); }), /The change failed\./);
  assert.equal(existsSync(lockOf(dir)), false);
  assert.equal(locked(lockOf(dir), "the count", () => "again"), "again");
});

test("taking a lock that links to a path below a file throws ENOTDIR at once", (t) => {
  const dir = newDir(t);
  writeFileSync(join(dir, "a-file"), "");
  symlinkSync(join(dir, "a-file", "lock"), lockOf(dir));

  // The holder takes the lock in a process of its own, so a wait that never ends cannot hold up
  // the tests. Had it taken the lock, it would print "holding" and let go at once, since `dir` is
  // there.
  const taken = spawnSync(process.execPath, ["--import", TSX, join(HELPERS, "lock-holder.ts"), dir, "until", dir], { encoding: "utf8", timeout: 15_000 });
  assert.deepEqual([taken.signal, taken.status, taken.stdout], [null, 1, ""], taken.stderr);
  assert.match(taken.stderr, /ENOTDIR/);
});

test("a run id is the time it started, then four hex digits", () => {
  assert.match(newRunId(new Date(2026, 11, 3, 21, 15, 0)), /^20261203-211500-[0-9a-f]{4}$/);
  assert.match(newRunId(new Date(2027, 0, 9, 8, 5, 7)), /^20270109-080507-[0-9a-f]{4}$/);
});

test("alive is true for a process that lives, and false for one that ended", () => {
  assert.equal(alive(process.pid), true);
  const ended = spawnSync(process.execPath, ["-e", ""]);
  assert.equal(ended.status, 0);
  assert.equal(alive(ended.pid!), false);
});
