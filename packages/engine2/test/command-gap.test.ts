// A route's command and the worker that starts it. The worker records the command's process in the
// run's files, under the run's lock, so a stop can end it once the worker is gone. This test kills
// the worker while it waits for that lock, right after it started the command's process.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readTranscript } from "../src/store.js";
import { alive, handoff, holdLock, processes, recordOf, runOf, start, world } from "./helpers/world.js";

test("a worker killed before it records its route's command leaves no command running after sous2 stop", async (t) => {
  const w = world(t, [{ match: "^Ship the change\\.$", tool: "echo ready", hold: "ship", calls: [handoff("Shipped.")], answer: "Done." }]);
  // The marker names the command's processes in ps. The command keeps its shell, so its marker shows.
  const marker = `ship-${process.pid}-${Date.now()}`;
  w.workflow("ship", ["---", "team:", "  agent:", "    to:", `      done: { run: ": ${marker}; echo $$ > cmd.pid; sleep 300; true" }`, "---", "Ship the change.", ""].join("\n"));
  t.after(() => {
    for (const pid of processes((command) => command.includes(marker))) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        process.kill(pid, "SIGKILL");
      }
    }
  });
  const id = await start(w, "ship");
  const run = runOf(w, id);
  await w.until("the turn to wait at its hold", () => readMembers(run).agent?.sessionId !== undefined && readTranscript(run, "agent").some((line) => line.kind === "toolCall"));

  // With the lock held, the worker starts the command and then waits to record it.
  const release = await holdLock(t, w, id);
  writeFileSync(join(w.dir, "ship"), "");
  await w.until("the command's process to start", () => processes((command) => command.includes(marker)).length > 0, 6000);
  const worker = recordOf(w, id).pid!;
  process.kill(worker, "SIGKILL");
  await w.until("the worker to end", () => !alive(worker), 10_000);
  release();
  assert.equal(readMembers(run).agent?.commandPid, undefined, "the worker died before it recorded the command");

  const stopped = await w.sous2("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  await w.until("no process of the command to be left", () => processes((command) => command.includes(marker)).length === 0, 10_000);
  const pidFile = join(recordOf(w, id).folder, "cmd.pid");
  assert.ok(!existsSync(pidFile), `the command never ran, since its process was not on record: it wrote ${existsSync(pidFile) ? readFileSync(pidFile, "utf8").trim() : ""}`);
});
