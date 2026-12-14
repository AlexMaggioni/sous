// The usage-limit wait, on the fakes with a real worker process (design 6.8, as the old loop did
// it): a limit makes the run wait for the reset with its record and its views saying so, and the
// entry then goes on in its session with "Continue the task."; a stop during the wait stops the run.
// The first test's reset counts from when the fake hits the limit, so the machine's speed does not
// decide whether it has passed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { stopRun } from "../src/control.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { runRows, runView } from "../src/views.js";
import { agent, plan } from "./helpers/plan.js";
import { handoff, promptOf, world } from "./helpers/world.js";

const PORT = plan("port", [agent("port", "Port the parser.")]);

test("a usage limit makes the run wait until the reset, and the entry then goes on in its session with Continue the task", async (t) => {
  // The fake puts the reset 5 seconds after it hits the limit, so a slow start cannot let the reset
  // pass first. It logs the reset it sent before the run can show the limit.
  const w = world(t, [
    { match: "Port the parser\\.$", limit: { resetsIn: 5 }, times: 1, calls: [] },
    { match: "^Continue the task\\.$", calls: [handoff("Ported the parser.")] },
  ]);
  const { id } = startRun(w.home, PORT, { project: w.projectDir });
  await w.until("the run to show the limit", () => w.record(id).limit !== undefined, 15_000);
  const resetsAt = w.log().find((line) => line.resetsAt !== undefined)?.resetsAt;
  assert.ok(typeof resetsAt === "number", "the fake logged the reset it sent");
  const limit = w.record(id).limit!;
  assert.equal(limit.entry, "port.1");
  const until = Date.parse(limit.until);
  assert.ok(until >= resetsAt * 1000 && until <= resetsAt * 1000 + 10_000, `the wait ends soon after the reset, not at ${limit.until}`);
  assert.equal(shownStatus(w.record(id)), "running");
  assert.deepEqual(runView(w.home, id).limit, limit);
  assert.deepEqual(runRows(w.home).find((row) => row.id === id)?.limit, limit);

  assert.equal(await w.settled(id, 30_000), "done");
  assert.ok(Date.now() >= resetsAt * 1000, "the run went on after the reset");
  assert.equal(w.record(id).result, "Ported the parser.");
  assert.equal(w.record(id).limit, undefined);
  const turns = w.turns();
  assert.deepEqual(turns.map(promptOf), ["Port the parser.", "Continue the task."]);
  assert.equal(turns[1]!.sessionId, turns[0]!.sessionId);
  assert.equal(turns[1]!.resume, true);
});

test("sous stop during the wait for a usage limit stops the run", async (t) => {
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const w = world(t, [{ match: "Port the parser\\.$", limit: { resetsAt }, times: 1, calls: [] }]);
  const { id } = startRun(w.home, PORT, { project: w.projectDir });
  await w.until("the run to show the limit", () => w.record(id).limit !== undefined, 15_000);

  const stopped = await stopRun(w.home, id);
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.reason, "The worker got SIGTERM, from sous stop or by hand.");
  assert.equal(w.record(id).limit, undefined);
  assert.equal(runView(w.home, id).limit, undefined);
  assert.deepEqual(w.turns().map(promptOf), ["Port the parser."]);
});
