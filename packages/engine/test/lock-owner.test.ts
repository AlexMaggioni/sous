// A lock belongs to the process that took it while that process lives, also when it stalls while
// it makes the lock. A lock held for 10 seconds counts as left behind, since no change takes that
// long and the process id of a process that died with it can be in use again.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { locked } from "../src/lock.js";
import { lockOf, readCount, writeCount } from "./helpers/count.js";

const HOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "helpers/lock-holder.ts");
const TSX = import.meta.resolve("tsx");
const pause = new Int32Array(new SharedArrayBuffer(4));

function newDir(t: { after(fn: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), "sous-lock-owner-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Starts a lock holder and gives it once it has printed `line`. */
async function holder(t: { after(fn: () => void): void }, dir: string, mode: "stall" | "hold", line: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", TSX, HOLDER, dir, mode], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  let out = "";
  await new Promise<void>((ready, failed) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes(`${line}\n`)) ready();
    });
    child.on("close", (code) => failed(new Error(`The lock holder ended with code ${code} before it printed ${line}.`)));
  });
  return child;
}

test("a process that stalls while it makes a lock keeps it, and no change runs beside its own", async (t) => {
  const dir = newDir(t);
  const stalling = await holder(t, dir, "stall", "stalled");
  const closed = new Promise<number | null>((done) => stalling.on("close", done));
  // A slow change: one that ran beside the stalled process's would undo its count or lose its own.
  locked(lockOf(dir), "the count", () => {
    const count = readCount(dir);
    Atomics.wait(pause, 0, 0, 1000);
    writeCount(dir, count + 1);
  });
  assert.equal(await closed, 0);
  assert.equal(readCount(dir), 2);
});

test("a lock held for 10 seconds counts as left behind, so a change goes through while its holder still lives", async (t) => {
  const dir = newDir(t);
  const holding = await holder(t, dir, "hold", "holding");
  locked(lockOf(dir), "the count", () => writeCount(dir, 10));
  assert.equal(holding.exitCode, null, "the holder still lives");
  assert.equal(readCount(dir), 10);
});
