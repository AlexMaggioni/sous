// The reason a stop writes for a run that waits, section 5.8 of
// docs/features/dynamic-workflows/DESIGN.md. A helper whose question went to the member that
// started it waited for that member, so its reason names the member. A run whose question waits for
// the person says the person, as before.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, world } from "./helpers/world.js";

test("a helper stopped while its question waited for its starter says it waited for that member's answer", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Move the data\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Which tables\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are agent,", match: "^The helper migrator was stopped before it sent a result\\.$", calls: [handoff("Stopped the move.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which tables?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Move the data.");
  await w.until("the agent to start its helper", () => recordOf(w, id).helpers?.[0] !== undefined);
  const helper = recordOf(w, id).helpers![0]!.id;
  await w.until("the question to reach the agent, and the agent to wait for migrator", () => {
    const asked = readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which tables?" && m.read);
    return asked && recordOf(w, helper).status === "waiting" && readMembers(runOf(w, id)).agent?.waits === true;
  });

  const stopped = await w.sous("stop", helper);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(recordOf(w, helper).reason, "Stopped while it waited for agent's answer.");
  const status = await w.sous("status", helper);
  assert.equal(status.code, 0, status.stdout + status.stderr);
  assert.match(status.stdout, /\n\nmigrator asked agent: Which tables\?\n\nstopped: Stopped while it waited for agent's answer\.\n$/);
  assert.doesNotMatch(status.stdout, /the person/);
});

test("a run stopped while its question waited for the person says it waited for the person", async (t) => {
  const w = world(t, [{ match: "^Book the meeting\\.$", calls: [handoff("Which day?", "person")], answer: "Asked." }]);
  const id = await start(w, "Book the meeting.");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(recordOf(w, id).reason, "Stopped while it waited for the person.");
});
