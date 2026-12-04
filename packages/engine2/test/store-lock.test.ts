// The run's files are written by more than one process: the worker, and commands such as tell,
// join and stop. A change to the record must not undo another's.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../src/home.js";
import { createRun, readRecord, runPaths } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";

const BUMP = resolve(dirname(fileURLToPath(import.meta.url)), "helpers/bump.ts");
const TSX = import.meta.resolve("tsx");

test("record changes from several processes at once all land", async () => {
  const home = homePaths(mkdtempSync(join(tmpdir(), "sous2-lock-")));
  const id = "20261203-120000-lock";
  const run = runPaths(home, id);
  createRun(run, { id, status: "running", createdAt: new Date().toISOString(), projectDir: home.home, folder: home.home, place: "folder", inputs: {}, brief: "Count.", team: promptTeam(), agents: {} });
  const processes = 4;
  const times = 300;
  const startAt = Date.now() + 1500;
  const codes = await Promise.all(
    Array.from({ length: processes }, () => {
      const child = spawn(process.execPath, ["--import", TSX, BUMP, home.home, id, String(startAt), String(times)], { stdio: ["ignore", "inherit", "inherit"] });
      return new Promise<number | null>((done) => child.on("close", done));
    }),
  );
  assert.deepEqual(codes, Array(processes).fill(0));
  assert.equal(readRecord(run)?.inputs.count, String(processes * times));
});
