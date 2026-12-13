// How the kit runs a connector program: a program that never answers is killed at the time limit,
// with its children, and one that exits before it reads its request fails its case.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { caseOf, fixture, recordingsOf, tempFolder } from "./helpers/kit.js";

/** Whether a process of that id still runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("a connector that never answers is killed at the time limit, with its process group", async () => {
  const pidFile = join(tempFolder(), "pids");
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings: { pidFile }, secrets: { TRACKER_TOKEN: "t" }, cursor: null, exchanges: [], expect: { deliveries: [] } },
  });
  const started = Date.now();
  const report = await runKit({ folder: fixture("hung"), recordings, timeoutMs: 1500 });
  assert.ok(Date.now() - started < 30_000, `the kit took ${Date.now() - started} ms`);
  assert.ok(
    caseOf(report, "01-poll.json").sentences.includes("01-poll.json, checks 2 and 4: The connector's poll gave no answer within 1.5 seconds, so the kit stopped it."),
    JSON.stringify(report.failures, null, 2),
  );
  const pids = readFileSync(pidFile, "utf8").split("\n").filter(Boolean).map(Number);
  assert.equal(pids.length, 2, "each of the case's two runs started a child");
  // A killed child goes once the system reaps it, which may take a moment.
  const until = Date.now() + 10_000;
  while (pids.some(alive) && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(pids.filter(alive), []);
});

test("a program that exits before it reads a large request fails its case, and the kit goes on", async () => {
  const big = "x".repeat(1_000_000);
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings: { big }, secrets: { TRACKER_TOKEN: "t" }, cursor: null, exchanges: [], expect: { deliveries: [] } },
    "02-report.json": {
      verb: "report",
      settings: {},
      secrets: { TRACKER_TOKEN: "t" },
      request: { delivery: { id: "1", source: "tracker", kind: "opened", at: "2026-12-13T10:00:00Z", raw: null }, status: "done", text: "Done.", run: "run-1" },
      exchanges: [],
    },
  });
  const report = await runKit({ folder: fixture("early-exit"), recordings });
  assert.ok(
    caseOf(report, "01-poll.json").sentences.includes("01-poll.json, checks 2 and 4: The connector's poll exited with code 3 and wrote no answer."),
    JSON.stringify(report.failures, null, 2),
  );
  assert.ok(
    caseOf(report, "02-report.json").sentences.includes("02-report.json, check 7: The connector's report exited with code 3 and wrote no answer."),
    JSON.stringify(report.failures, null, 2),
  );
});
