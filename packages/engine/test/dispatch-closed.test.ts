// Once the home's dispatcher in this process stopped, as the server's stop and a test's end stop it,
// a worker that ends begins no queued run: nothing makes the dispatcher again but a start, an
// answer or a server.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startRun, stopDispatch } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { write } from "./helpers/files.js";
import { plan, script } from "./helpers/plan.js";
import { release, waitFor, world } from "./helpers/world.js";

test("a worker that ends after the home's dispatcher stopped begins no queued run", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const queued = startRun(w.home, plan("quick", [script("work", { run: "true" })]), { project: w.projectDir }).id;
  assert.equal(w.record(queued).status, "queued");

  stopDispatch(w.home);
  release(w, "go-busy");
  await w.until("the busy run to end", () => shownStatus(w.record(busy)) === "done");
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(w.record(queued).status, "queued");
  assert.equal(w.record(queued).pid, undefined, "no worker started");
});
