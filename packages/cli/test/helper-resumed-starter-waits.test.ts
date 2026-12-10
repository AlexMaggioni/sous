// A helper resumed while its starter's run waits for the person still reaches its starter. Section
// 5.5 of docs/features/dynamic-workflows/DESIGN.md says "The starter gets the question whatever it
// was doing. A starter that handed off earlier gets a turn for it, since a member works when a
// message waits for it", and 5.8 says "sous resume <helper> brings it back. The resume deletes
// endedAt, so the helper is pending again, and its next ending is delivered as any other." Here the
// member that started the helper asked the person after the helper's first stop, so its run waits,
// and nobody answers. The resumed helper's ending, its question and a second stop of it each give
// the member a turn, with no answer from the person. The resume says the starter's run goes on.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, messagesFrom, promptOf, recordOf, runOf, start, startCall, startedHelper, turnWith, turnsOf, world, type FakeRule, type World } from "./helpers/world.js";

const STOPPED = "The helper migrator was stopped before it sent a result.";
const QUESTION = "Should I move the tables myself?";
const AGAIN = "The migrator stopped again. Should I move the tables myself?";

/**
 * The agent starts the migrator, the test stops it, the agent asks the person, and the test resumes
 * the migrator while the agent's run waits for the answer. `migrator` is the migrator's rule for its
 * turn after the resume, and `agent` the agent's rules for what the migrator sends then.
 */
async function resumedWhileWaiting(t: { after(fn: () => void): void }, migrator: FakeRule, agent: FakeRule[]): Promise<{ w: World; id: string; helper: string }> {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: `^${STOPPED}$`, times: 1, calls: [handoff(QUESTION, "person")], answer: "Asked." },
    ...agent,
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", ...migrator },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = (await startedHelper(w, id)).id;
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper))[0]?.read === true);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);
  const stopped = await w.sous("stop", helper);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const waited = await w.sous("wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(JSON.parse(waited.stdout), { id, status: "waiting", question: QUESTION }, "the agent's run waits for the person");

  const back = await w.sous("resume", helper);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  assert.equal(back.stdout, `Run ${helper} goes on.\nIts starter, agent of run ${id}, goes on.\n`, "the resume says that the starter's run goes on too");
  return { w, id, helper };
}

/** The texts of the person's messages in the run: the brief alone, since the person never answers. */
const fromPerson = (w: World, id: string) => messagesFrom(w, id, "person").map(([, text]) => text);


test("the ending of a helper resumed while its starter waits for the person reaches the starter", async (t) => {
  const { w, id, helper } = await resumedWhileWaiting(t, { calls: [handoff("Migrated.")], answer: "Done." }, [{ system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." }]);

  const turn = await turnWith(w, "Migrated.");
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper}, is done. No helper of yours still works. The message below is from migrator.\n\n`, "Migrated."]);
  assert.deepEqual(fromPerson(w, id), ["Migrate the database."], "the person never answered");
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout, "The database moved.\n", "the agent went on from the helper's result without the person's answer");
  assert.equal(recordOf(w, id).helpers![0]!.delivered, recordOf(w, helper).endedAt, "the ending went to the agent once");
  assert.deepEqual(turnsOf(w.turns(), "agent").map(promptOf), ["Migrate the database.", STOPPED, "Migrated."]);
});

test("the question of a helper resumed while its starter waits for the person reaches the starter", async (t) => {
  const asks = "Should the audit tables move too?";
  const { w, id, helper } = await resumedWhileWaiting(t, { calls: [handoff(asks, "person")], answer: "Asked." }, [{ system: "You are agent,", match: "^Should the audit tables move too\\?$", calls: [], answer: "Thinking." }]);

  const turn = await turnWith(w, asks);
  assert.deepEqual(turn.texts, [
    `The helper migrator, run ${helper}, asks the question below and waits for your answer. Answer with: sous tell ${helper} "<answer>". If only the person can answer, ask them with handoff, then pass the answer on. Your one helper still works: migrator. migrator waits for your answer. The message below is from migrator.\n\n`,
    asks,
  ]);
  assert.deepEqual(messagesFrom(w, id, "migrator"), [["agent", STOPPED, undefined], ["agent", asks, { run: helper, member: "migrator" }]]);
  assert.deepEqual(fromPerson(w, id), ["Migrate the database."], "the person never answered");
  await w.until("the migrator to wait for the agent's answer", () => recordOf(w, helper).status === "waiting");
});

test("a stop of a helper resumed while its starter waits for the person reaches the starter", async (t) => {
  const { w, id, helper } = await resumedWhileWaiting(t, { hold: "never-made", answer: "Moving." }, [{ system: "You are agent,", match: `^${STOPPED}$`, calls: [handoff(AGAIN, "person")], answer: "Asked again." }]);
  await w.until("the migrator to work again", () => recordOf(w, helper).status === "running" && readMembers(runOf(w, helper)).migrator?.running === true);

  const again = await w.sous("stop", helper);
  assert.equal(again.code, 0, again.stdout + again.stderr);
  assert.equal(again.stdout, `Run ${helper} is stopped.\nIts starter, agent of run ${id}, gets a message that it stopped.\n`);
  await w.until("the agent's turn on the second stop", () => turnsOf(w.turns(), "agent").filter((turn) => promptOf(turn) === STOPPED).length === 2);
  const turn = turnsOf(w.turns(), "agent").filter((one) => promptOf(one) === STOPPED)[1]!;
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper}, is stopped. sous resume ${helper} lets it go on. No helper of yours still works. The message below is from migrator.\n\n`, STOPPED]);
  const waited = await w.sous("wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(JSON.parse(waited.stdout), { id, status: "waiting", question: AGAIN }, "the agent asked the person again after the stop");
  assert.deepEqual(fromPerson(w, id), ["Migrate the database."], "the person never answered");
  assert.deepEqual(turnsOf(w.turns(), "agent").map(promptOf), ["Migrate the database.", STOPPED, STOPPED]);
});
