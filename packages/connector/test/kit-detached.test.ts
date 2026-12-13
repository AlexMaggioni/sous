// A connector that starts a detached child holding its stdout: the child is in a process group of
// its own, so the kit's kill of the program's group misses it, and stdout never closes while it
// lives. The kit settles anyway: soon after the program exits, or at the time limit.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { caseOf, fixture, recordingsOf, recordingsWith, tempFolder, type Case } from "./helpers/kit.js";

/** Ends each child the fixture started, which lives 60 seconds otherwise. */
function killChildren(pidFile: string): void {
  if (!existsSync(pidFile)) return;
  for (const pid of readFileSync(pidFile, "utf8").split("\n").filter(Boolean).map(Number)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It has ended.
    }
  }
}

test("a program that answers while a detached child holds its stdout passes, and the kit does not wait for the child", { timeout: 30_000 }, async (t) => {
  const pidFile = join(tempFolder(), "pids");
  t.after(() => killChildren(pidFile));
  const withPidFile = (kase: Case) => ({ ...kase, settings: { ...kase.settings, pidFile } });
  const recordings = recordingsWith({ "01-poll-first.json": withPidFile, "02-poll-restart.json": withPidFile });
  const report = await runKit({ folder: fixture("detached"), recordings, timeoutMs: 10_000 });
  assert.deepEqual(report.failures, []);
});

test("a program that never answers while a detached child holds its stdout is stopped at the time limit", { timeout: 30_000 }, async (t) => {
  const pidFile = join(tempFolder(), "pids");
  t.after(() => killChildren(pidFile));
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings: { pidFile, hang: true }, secrets: { TRACKER_TOKEN: "t" }, cursor: null, exchanges: [], expect: { deliveries: [] } },
  });
  const report = await runKit({ folder: fixture("detached"), recordings, timeoutMs: 1500 });
  assert.ok(
    caseOf(report, "01-poll.json").sentences.includes("01-poll.json, checks 2 and 4: The connector's poll gave no answer within 1.5 seconds, so the kit stopped it."),
    JSON.stringify(report.failures, null, 2),
  );
});
