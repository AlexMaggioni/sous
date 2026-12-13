// A queued run reads its named secrets when its step starts, after it begins, not when it is queued:
// a value changed while the run waits is the one its script sees.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { write } from "./helpers/files.js";
import { plan, script } from "./helpers/plan.js";
import { release, waitFor, world } from "./helpers/world.js";

test("a queued run's script sees the secret's value of when the run begins, not of when it was queued", async (t) => {
  const w = world(t);
  write(w.projectDir, { ".sous/config.json": JSON.stringify({ concurrency: 1 }) });
  writeFileSync(w.home.secrets, "QUEUED_TOKEN=at-the-queue\n", { mode: 0o600 });
  const saw = join(w.dir, "saw.txt");
  const busy = startRun(w.home, plan("busy", [script("work", { run: waitFor(w, "go-busy") })]), { project: w.projectDir }).id;
  const step = { ...script("work", { run: `printf '%s' "$QUEUED_TOKEN" > '${saw}'` }), secrets: ["QUEUED_TOKEN"] };
  const queued = startRun(w.home, plan("later", [step]), { project: w.projectDir, place: "folder" }).id;
  assert.equal(w.record(queued).status, "queued");

  writeFileSync(w.home.secrets, "QUEUED_TOKEN=at-the-begin\n", { mode: 0o600 });
  release(w, "go-busy");
  await w.until("the queued run to begin", () => w.record(queued).status !== "queued");
  assert.equal(await w.settled(queued), "done");
  assert.equal(readFileSync(saw, "utf8"), "at-the-begin");
  assert.equal(await w.settled(busy), "done");
});
