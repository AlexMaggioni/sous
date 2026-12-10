// A stop of one helper, section 5.8 of docs/features/dynamic-workflows/DESIGN.md (open point 6).
// sous stop <helper>, and the page's Stop, tell the member that started it with a message from the
// helper, and set the helper's delivered to its endedAt in the same locked change. The member then
// no longer waits for it, a resume of the tree leaves it stopped, and only sous resume <helper>
// brings it back. A stop of the starter's run tells nobody, as before.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RunRecord } from "../src/store.js";
import { readMembers, readMessages } from "../src/store.js";
import { post } from "./helpers/api.js";
import { handoff, messagesFrom, promptOf, recordOf, runOf, start, startCall, startedHelper, turnsOf, world, type FakeRule, type World } from "./helpers/world.js";

const STOPPED = "The helper migrator was stopped before it sent a result.";

/** The agent starts the helper migrator, which works until it is stopped. */
const MIGRATOR: FakeRule[] = [
  { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
  { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
];

/** The helper's entry in its starter's record. */
const entryOf = (w: World, id: string, helper: string) => recordOf(w, id).helpers!.find((one) => one.id === helper)!;

/** Waits until the helper works on its task and its starter's member waits for it. */
async function working(w: World, id: string, helper: string, member = "agent"): Promise<void> {
  await w.until("the helper to read its task", () => readMessages(runOf(w, helper))[0]?.read === true);
  await w.until(`${member} to wait for its helpers`, () => readMembers(runOf(w, id))[member]?.waits === true);
}

/** Checks the message the stop wrote, and that the helper's delivered is its endedAt. */
function toldStarter(w: World, id: string, helper: RunRecord): void {
  assert.equal(helper.status, "stopped");
  assert.deepEqual(messagesFrom(w, id, "migrator"), [["agent", STOPPED, undefined]], "one message from the helper, with no by");
  assert.equal(entryOf(w, id, helper.id).delivered, helper.endedAt, "the stop counts as the helper's ending");
}

test("sous stop of a helper tells the member that started it, which no longer waits for it", async (t) => {
  const w = world(t, [...MIGRATOR, { system: "You are agent,", match: `^${STOPPED}$`, calls: [handoff("Went on without the migrator.")], answer: "Done." }]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await working(w, id, helper.id);

  const stopped = await w.sous("stop", helper.id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(stopped.stdout, `Run ${helper.id} is stopped.\nIts starter, agent of run ${id}, gets a message that it stopped.\n`);
  toldStarter(w, id, recordOf(w, helper.id));

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Went on without the migrator.");
  const turn = turnsOf(w.turns(), "agent").at(-1)!;
  assert.equal(promptOf(turn), STOPPED);
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is stopped. sous resume ${helper.id} lets it go on. No helper of yours still works. The message below is from migrator.\n\n`, STOPPED]);
  assert.equal(recordOf(w, helper.id).status, "stopped", "the helper stays stopped");
});

test("a stop of the starter's run tells nobody, and a resume of the tree sends no stop message", async (t) => {
  const w = world(t, [
    ...MIGRATOR,
    { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await working(w, id, helper.id);

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  assert.equal(stopped.stdout, `Run ${id} is stopped.\nIts helper migrator, run ${helper.id}, is stopped.\n`);
  assert.deepEqual(messagesFrom(w, id, "migrator"), [], "the stop of the run told nobody");
  assert.equal(entryOf(w, id, helper.id).delivered, undefined);

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout, `Run ${id} goes on.\nIts helper migrator, run ${helper.id}, goes on.\n`);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The database moved.");
  assert.deepEqual(messagesFrom(w, id, "migrator"), [["agent", "Migrated.", undefined]], "the helper's result, and no stop message");
});

test("a resume of the tree leaves a helper stopped alone as it is, and sous resume of the helper brings it back", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." }), startCall({ name: "indexer", prompt: "Build the indexes." })], answer: "Started two." },
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [], answer: "Waiting for the indexer." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The tables moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Migrated.")], answer: "Done." },
    { system: "You are indexer,", hold: "never-made", answer: "Indexing." },
  ]);
  const id = await start(w, "Migrate the database.");
  await w.until("the agent to start two helpers", () => (recordOf(w, id).helpers ?? []).length === 2);
  const [migrator, indexer] = recordOf(w, id).helpers!.map((one) => one.id) as [string, string];
  await w.until("both helpers to read their tasks", () => [migrator, indexer].every((one) => readMessages(runOf(w, one))[0]?.read === true));
  await w.until("the agent to wait for its helpers", () => readMembers(runOf(w, id)).agent?.waits === true);

  const alone = await w.sous("stop", migrator);
  assert.equal(alone.code, 0, alone.stdout + alone.stderr);
  toldStarter(w, id, recordOf(w, migrator));
  await w.until("the agent's turn on the stop, and its wait for the indexer", () => turnsOf(w.turns(), "agent").some((turn) => promptOf(turn) === STOPPED) && readMembers(runOf(w, id)).agent?.waits === true);
  assert.equal(recordOf(w, id).status, "running", "the agent still waits for the indexer");

  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  assert.equal(resumed.stdout, `Run ${id} goes on.\nIts helper indexer, run ${indexer}, goes on.\n`, "the tree's resume skips the helper stopped alone");
  assert.equal(recordOf(w, migrator).status, "stopped");
  assert.deepEqual(messagesFrom(w, id, "migrator"), [["agent", STOPPED, undefined]], "no second stop message");

  const back = await w.sous("resume", migrator);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  assert.equal(back.stdout, `Run ${migrator} goes on.\n`);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The tables moved.");
  assert.deepEqual(
    messagesFrom(w, id, "migrator").map(([, text]) => text),
    [STOPPED, "Migrated."],
    "the helper's next ending reached the agent",
  );
  const turn = turnsOf(w.turns(), "agent").at(-1)!;
  assert.deepEqual(turn.texts, [`The helper migrator, run ${migrator}, is done. 1 of your 2 helpers still works: indexer. The message below is from migrator.\n\n`, "Migrated."]);
});

test("the page's Stop of a helper tells its starter too", async (t) => {
  const w = world(t, [...MIGRATOR, { system: "You are agent,", match: `^${STOPPED}$`, calls: [handoff("Went on without the migrator.")], answer: "Done." }]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await working(w, id, helper.id);
  const url = await w.serve();

  const stopped = await post(url, `/runs/${helper.id}/stop`);
  assert.equal(stopped.status, 200, JSON.stringify(stopped.json));
  assert.equal(stopped.json.out, `Run ${helper.id} is stopped.\nIts starter, agent of run ${id}, gets a message that it stopped.`);
  toldStarter(w, id, recordOf(w, helper.id));
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Went on without the migrator.");
});
