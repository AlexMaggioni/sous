// The run's lock belongs to the process that took it while that process lives, also when it stalls
// while it makes the lock. A lock held for 10 seconds counts as left behind, since no change takes
// that long and the process id of a process that died with it can be in use again.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../src/home.js";
import { createRun, readRecord, runPaths, updateRecord, type RunPaths } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";

const HOLDER = resolve(dirname(fileURLToPath(import.meta.url)), "helpers/lock-holder.ts");
const TSX = import.meta.resolve("tsx");
const pause = new Int32Array(new SharedArrayBuffer(4));

function newRun(t: { after(fn: () => void): void }): { home: string; run: RunPaths } {
  const home = homePaths(mkdtempSync(join(tmpdir(), "sous2-lock-owner-")));
  t.after(() => rmSync(home.home, { recursive: true, force: true }));
  const id = "20261203-120000-owner";
  const run = runPaths(home, id);
  createRun(run, { id, status: "running", createdAt: new Date().toISOString(), projectDir: home.home, folder: home.home, place: "folder", inputs: {}, brief: "Count.", team: promptTeam(), agents: {} });
  return { home: home.home, run };
}

/** Starts a lock holder and gives it once it has printed `line`. */
async function holder(t: { after(fn: () => void): void }, home: string, mode: "stall" | "hold", line: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["--import", TSX, HOLDER, home, "20261203-120000-owner", mode], { stdio: ["ignore", "pipe", "inherit"] });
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

test("a process that stalls while it makes the run's lock keeps it, and no change runs beside its own", async (t) => {
  const { home, run } = newRun(t);
  const stalling = await holder(t, home, "stall", "stalled");
  const closed = new Promise<number | null>((done) => stalling.on("close", done));
  // A slow change: one that ran beside the stalled process's would undo its count or lose its own.
  updateRecord(run, (record) => {
    const count = Number(record.inputs.count ?? "0");
    Atomics.wait(pause, 0, 0, 1000);
    record.inputs.count = String(count + 1);
  });
  assert.equal(await closed, 0);
  assert.equal(readRecord(run)?.inputs.count, "2");
});

test("a lock held for 10 seconds counts as left behind, so a change goes through while its holder still lives", async (t) => {
  const { home, run } = newRun(t);
  const holding = await holder(t, home, "hold", "holding");
  updateRecord(run, (record) => {
    record.inputs.count = "10";
  });
  assert.equal(holding.exitCode, null, "the holder still lives");
  assert.equal(readRecord(run)?.inputs.count, "10");
});
