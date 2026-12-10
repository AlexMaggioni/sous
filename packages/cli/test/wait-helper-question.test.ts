// sous wait on a helper, section 5.8 of docs/features/dynamic-workflows/DESIGN.md. It exits 3 while
// the helper waits for its starter's answer, since the helper's run waits. The question went to the
// member that started the helper, so sous wait names that member and its run, on stderr and in
// --json, and the person can tell the question is not theirs alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, release, runOf, start, startCall, startedHelper, waitFor, world } from "./helpers/world.js";

test("sous wait on a helper whose question went to its starter names that starter", async (t) => {
  const w = world(t);
  w.rules([
    {
      system: "You are agent,",
      match: "^Migrate the database\\.$",
      calls: [startCall({ name: "migrator", prompt: "Move the tables." })],
      run: waitFor(w, "go-agent"),
      answer: "Started a migrator.",
    },
    { system: "You are agent,", answer: "Noted." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the question to reach the agent", () => readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which database?"));
  await w.until("the migrator to wait", () => recordOf(w, helper.id).status === "waiting");

  const waited = await w.sous("wait", helper.id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.equal(waited.stdout, "Which database?\n");
  assert.equal(waited.stderr, `It is a question to agent of run ${id}, which started this run.\n`);

  const json = await w.sous("wait", helper.id, "--json");
  assert.equal(json.code, 3, json.stdout + json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { id: helper.id, status: "waiting", question: "Which database?", to: { run: id, member: "agent" } });
  release(w, "go-agent");
});
