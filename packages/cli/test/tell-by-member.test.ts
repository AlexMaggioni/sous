// Messages down, section 5.7 of docs/features/dynamic-workflows/DESIGN.md. A member's sous tell is
// a tell from the person that records its sender in `by`. It steers into a running turn with a
// sentence that names the sender, it is a waiting member's next prompt with that sentence as the
// note, and it never answers an approval, which only the person gives. The person's own tell keeps
// steering its plain text, as story 11 holds.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, sousAs, start, startCall, turnsOf, world, type World } from "./helpers/world.js";

/** The texts of the steers the fakes logged in `state`, oldest first. */
const steers = (w: World, state: "queued" | "read") => w.log().flatMap((line) => (line.steer !== undefined && line.state === state ? [(line.steer as { text: string }).text] : []));

/** A run of the member agent that ends at once, so its id can sign a tell. */
async function otherRun(w: World): Promise<string> {
  const { id, status } = await runToEnd(w, "Say hello.");
  assert.equal(status, "done");
  return id;
}

/** The rule that ends the run `Say hello.` starts. */
const HELLO = { match: "^Say hello\\.$", calls: [handoff("Hello.")], answer: "Done." };

test("a member's tell steers into its helper's running turn with a sentence that names it, and the person's tell still steers its plain text", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Move the data\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Moved, and kept the audit logs\\.$", calls: [handoff("The data moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", tool: "true", hold: "go", calls: [handoff("Moved, and kept the audit logs.")], answer: "Done." },
  ]);
  const id = await start(w, "Move the data.");
  await w.until("the agent to start its helper", () => recordOf(w, id).helpers?.[0] !== undefined);
  const helper = recordOf(w, id).helpers![0]!;
  const child = runOf(w, helper.id);
  await w.until("the migrator to read its task", () => readMessages(child)[0]?.read === true);

  const told = await sousAs(w, "agent", id, "tell", helper.id, "Keep the audit logs.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to migrator.");
  await w.until("the agent's message to reach the running turn", () => steers(w, "queued").some((text) => text.endsWith("Keep the audit logs.")));
  assert.deepEqual(steers(w, "queued"), ["The message below is from agent, which started this run.\n\nKeep the audit logs."]);

  const person = await w.sous("tell", helper.id, "Skip the temp tables.");
  assert.equal(person.code, 0, person.stdout + person.stderr);
  await w.until("the person's message to reach the running turn", () => steers(w, "queued").length === 2);
  assert.equal(steers(w, "queued")[1], "Skip the temp tables.", "the person's tell steers its text alone");
  writeFileSync(join(w.dir, "go"), "");

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The data moved.");
  assert.deepEqual(steers(w, "read"), steers(w, "queued"), "the program read both in the turn");
  assert.equal(turnsOf(w.turns(), "migrator").length, 1, "both went into the running turn, and started no turn of their own");
  assert.deepEqual(
    readMessages(child)
      .filter((m) => m.from === "person" && !m.brief)
      .map((m) => [m.text, m.by, m.steered, m.read]),
    [
      ["Keep the audit logs.", { run: id, member: "agent" }, true, true],
      ["Skip the temp tables.", undefined, true, true],
    ],
  );
});

test("a member's tell to a member between turns is its next prompt, with a note that names the member and its run", async (t) => {
  const w = world(t, [
    HELLO,
    { match: "^Book the meeting\\.$", calls: [handoff("Which day?", "person")], answer: "Asked." },
    { match: "^Friday\\.$", calls: [handoff("Booked for Friday.")], answer: "Done." },
  ]);
  const other = await otherRun(w);
  const id = await start(w, "Book the meeting.");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);

  const told = await sousAs(w, "agent", other, "tell", id, "Friday.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Booked for Friday.");

  const last = w.turns().at(-1)!;
  // Claude Code gets the note as a text of its own, with a blank line after it.
  assert.deepEqual(last.texts, [`The message below is from agent of run ${other}.\n\n`, "Friday."]);
  const message = readMessages(runOf(w, id)).find((m) => m.text === "Friday.");
  assert.deepEqual(message?.by, { run: other, member: "agent" });
  assert.equal(message.steered, undefined, "it waited for the turn");
});

test("a member's tell to a member that waits for the person's approval is refused, and writes nothing", async (t) => {
  const w = world(t, [HELLO, { match: "^Write this week's newsletter\\.$", calls: [handoff("Draft: Ten tips for tidy dates.", "person")], answer: "Asked." }]);
  w.workflow("newsletter", ["---", "team:", "  writer:", "    to:", "      person: { approval: true }", "      done: {}", "---", "Write this week's newsletter.", ""].join("\n"));
  const other = await otherRun(w);
  const id = await start(w, "newsletter");
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  const before = readMessages(runOf(w, id));

  const refusal = `sous: Run ${id}: writer waits for the person's approval, which only the person gives. Tell it after the person answers.`;
  for (const args of [["Send it as it is."], ["writer", "Send it as it is."]]) {
    const told = await sousAs(w, "agent", other, "tell", id, ...args);
    assert.equal(told.code, 1, told.stdout + told.stderr);
    assert.equal(told.stderr.trim(), refusal);
    assert.equal(told.stdout, "");
  }
  assert.deepEqual(readMessages(runOf(w, id)), before, "the draft still waits for the person, and no message went");
  assert.equal(recordOf(w, id).status, "waiting");
});
