// A server makes its home's dispatcher when it starts (triggers design 9.5): the queue is read
// again and looked at every two seconds, with no request needed. So a run queued under one server
// begins under the next once its slot frees, even when the run that held the slot had a worker
// that no process of this server started.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { test } from "node:test";
import { alive } from "../src/lock.js";
import { createRun, runPaths, updateRecord } from "../src/store.js";
import { write } from "./helpers/files.js";
import { plan, record, script } from "./helpers/plan.js";
import { queueIds, statuses } from "./helpers/queue.js";
import { server } from "./helpers/server.js";
import { world } from "./helpers/world.js";

test("a run queued under one server begins under the next once its slot frees, with no request to the new server", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }), ".sous/workflows/quick.yaml": "steps:\n  - id: work\n    run: 'true'\n" });
  // The run that holds the project's one slot works on a process no server of this test started.
  const sleeper = spawn("sleep", ["60"], { stdio: "ignore" });
  t.after(() => sleeper.kill("SIGKILL"));
  const pid = sleeper.pid!;
  mkdirSync(w.home.runs, { recursive: true });
  createRun(runPaths(w.home, "r-busy"), { ...record("r-busy", plan("busy", [script("work", { run: "true" })]), w.projectDir), pid });

  const first = await server(t, w);
  const started = await first.client.runs.start({ project: w.projectDir, workflow: "quick" });
  assert.deepEqual(started.queued, { ahead: 0 });
  await first.stop();

  await server(t, w);
  assert.equal(w.record(started.id).status, "queued", "the slot is still taken");
  // The busy run ends, as its worker would end it.
  updateRecord(runPaths(w.home, "r-busy"), (busy) => void (busy.status = "done"));
  sleeper.kill("SIGKILL");
  await w.until("the busy run's process to end", () => !alive(pid));

  await w.until("the queued run to begin and end", () => w.record(started.id).status === "done", 10_000);
  assert.deepEqual(statuses(w, started.id), ["queued", "running", "done"]);
  assert.deepEqual(queueIds(w), []);
});
