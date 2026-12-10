// sous wait on a run with no helper, section 5.8 of docs/features/dynamic-workflows/DESIGN.md. The
// run's own question makes sous wait exit 3 while the run still runs only when a helper is pending.
// With no helper, a member that asked while another member works leaves the run running, and sous
// wait goes on waiting until the run waits or ends, as before helpers.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, world } from "./helpers/world.js";

test("sous wait goes on waiting while one member's question is open and another member works, with no helper", async (t) => {
  const w = world(t, [
    { system: "You write", match: "^Write the notes\\.$", calls: [handoff("Which format?", "person")], answer: "Asked." },
    { system: "You write", match: "(^|\\n)hi$", calls: [handoff("Writer asks again.", "person")], answer: "Asked." },
    { system: "You edit", match: "(^|\\n)hi$", hold: "go", calls: [handoff("Editor asks.", "person")], answer: "Asked." },
  ]);
  w.agent("writer", "You write the notes.\n");
  w.agent("editor", "You edit the notes.\n");
  const id = await start(w, "--team", "writer,editor", "Write the notes.");
  const first = await w.sous("wait", id);
  assert.equal(first.code, 3, first.stdout + first.stderr);

  const told = await w.sous("tell", id, "writer,editor", "hi");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const run = runOf(w, id);
  await w.until("the writer to ask again while the editor works", () => readMessages(run).some((m) => m.text === "Writer asks again.") && readMembers(run).editor?.running === true && !readMembers(run).writer?.running);
  assert.equal(recordOf(w, id).helpers, undefined, "the run has no helper");

  const waited = await w.sous("wait", id, "--json", "--timeout", "2");
  assert.equal(waited.code, 5, waited.stdout + waited.stderr);
  assert.deepEqual(JSON.parse(waited.stdout), { id, status: "running" });

  writeFileSync(join(w.dir, "go"), "");
  const ended = await w.sous("wait", id, "--json");
  assert.equal(ended.code, 3, ended.stdout + ended.stderr);
  assert.equal((JSON.parse(ended.stdout) as { status: string }).status, "waiting");
});
