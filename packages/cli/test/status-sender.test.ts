// Who sent a message and whom a question waits for, in sous status and sous log, as the page says
// it (section 5.7 of docs/features/dynamic-workflows/DESIGN.md). A member's tell is named after the
// member, with its run when that member did not start the run, in place of "person". A helper's
// question that went to its starter reads "asked <member>", since it does not wait for the person.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, sousAs, start, startCall, world } from "./helpers/world.js";

test("a member's tell from another run reads as that member of its run, in sous status and sous log", async (t) => {
  const w = world(t, [
    { match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." },
    { match: "^Book the meeting\\.$", calls: [handoff("Which day?", "person")], answer: "Asked." },
    { match: "^Friday\\.$", calls: [handoff("Booked for Friday.")], answer: "Done." },
  ]);
  const other = (await runToEnd(w, "Say hello.")).id;
  const id = await start(w, "Book the meeting.");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);

  const told = await sousAs(w, "agent", other, "tell", id, "Friday.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const seq = readMessages(runOf(w, id)).find((m) => m.text === "Friday.")!.seq;

  const status = await w.sous("status", id);
  assert.match(status.stdout, new RegExp(`\\n#${seq} agent of run ${other} -> agent: Friday\\.\\n`));
  const log = await w.sous("log", id);
  assert.match(log.stdout, new RegExp(`\\n-- #${seq} agent of run ${other} -> agent  `));
  assert.match(log.stdout, /^-- #1 person -> agent {2}/, "the person's own message still reads person");
});

test("a helper's question to its starter reads asked <member> in sous status, and the starter's answer names the starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Move the data\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Which tables\\?$", calls: [], answer: "Thinking it over." },
    { system: "You are agent,", match: "^Moved the audit tables\\.$", calls: [handoff("The data moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which tables?", "person")], answer: "Asked." },
    { system: "You are migrator,", match: "^The audit tables\\.$", calls: [handoff("Moved the audit tables.")], answer: "Done." },
  ]);
  const id = await start(w, "Move the data.");
  await w.until("the agent to start its helper", () => recordOf(w, id).helpers?.[0] !== undefined);
  const helper = recordOf(w, id).helpers![0]!.id;
  await w.until("the question to reach the agent, and the agent to wait for migrator", () => {
    const asked = readMessages(runOf(w, id)).some((m) => m.from === "migrator" && m.text === "Which tables?" && m.read);
    return asked && recordOf(w, helper).status === "waiting" && readMembers(runOf(w, id)).agent?.waits === true;
  });

  const waiting = await w.sous("status", helper);
  assert.equal(waiting.code, 0, waiting.stdout + waiting.stderr);
  assert.match(waiting.stdout, /\n\nmigrator asked agent: Which tables\?\n$/);
  assert.doesNotMatch(waiting.stdout, /waits for you/);

  const told = await sousAs(w, "agent", id, "tell", helper, "The audit tables.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The data moved.");
  const seq = readMessages(runOf(w, helper)).find((m) => m.text === "The audit tables.")!.seq;

  const status = await w.sous("status", helper);
  assert.match(status.stdout, new RegExp(`\\n#${seq} agent -> migrator: The audit tables\\.\\n`));
  const log = await w.sous("log", helper);
  assert.match(log.stdout, new RegExp(`\\n-- #${seq} agent -> migrator  `));
});
