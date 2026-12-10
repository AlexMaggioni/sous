// A helper counts as pending until its ending went to the member that started it, section 5.6 of
// docs/features/dynamic-workflows/DESIGN.md: "a helper stopped alone is not pending once its stop
// went to its starter", and 5.8: "pendingHelpers skips a helper whose run is stopped with
// delivered === endedAt". A helper whose worker got SIGTERM by hand is stopped, and no stop went to
// its starter, so its starter's member goes on waiting for it. A helper resumed after a stop alone
// is pending again, and its later stop by hand does not count as the first stop's ending.

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { readMembers, readMessages } from "../src/store.js";
import { handoff, messagesFrom, promptOf, recordOf, release, runOf, start, startCall, startedHelper, turnOn, turnsOf, waitFor, world, type World } from "./helpers/world.js";

const STOPPED = "The helper migrator was stopped before it sent a result.";
const BY_HAND = "The worker got SIGTERM, from sous stop or by hand.";

/** Stops the helper's worker with SIGTERM, as a person's kill does, and waits until the helper is stopped. */
async function killByHand(w: World, helper: string): Promise<void> {
  process.kill(recordOf(w, helper).pid!, "SIGTERM");
  await w.until("the helper's worker to stop", () => recordOf(w, helper).status === "stopped");
  assert.equal(recordOf(w, helper).reason, BY_HAND);
}

/** Checks that the agent still waits for its helper after the starter's loop had several of its 200 ms looks. */
async function stillWaits(w: World, id: string, prompts: string[]): Promise<void> {
  await pause(1000);
  assert.equal(recordOf(w, id).status, "running");
  assert.equal(readMembers(runOf(w, id)).agent?.waits, true, "the agent waits for its helper");
  assert.deepEqual(turnsOf(w.turns(), "agent").map(promptOf), prompts, "the agent took no turn without its helper's ending");
}

test("a helper whose worker got SIGTERM by hand stays pending, so the member that started it waits", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  await killByHand(w, helper.id);
  assert.equal(recordOf(w, id).helpers![0]!.delivered, undefined, "no stop went to the starter");
  assert.deepEqual(
    messagesFrom(w, id, "migrator"),
    [],
    "the agent got no message from the migrator",
  );
  await stillWaits(w, id, ["Migrate the database."]);

  const resumed = await w.sous("resume", helper.id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout, "The database moved.\n");
  const turn = await turnOn(w, "Migrated.");
  assert.deepEqual(turn.texts, [`The helper migrator, run ${helper.id}, is done. No helper of yours still works. The message below is from migrator.\n\n`, "Migrated."]);
  assert.deepEqual(turnsOf(w.turns(), "agent").map(promptOf), ["Migrate the database.", "Migrated."]);
});

test("a helper stopped alone, resumed, then stopped by hand is pending again, so the member that started it waits", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    // The agent's turn on the stop waits in a command until the test resumed the migrator, so the migrator is pending when the turn ends.
    { system: "You are agent,", match: `^${STOPPED}$`, calls: [], run: waitFor(w, "go-agent"), answer: "Noted." },
    { system: "You are agent,", match: "^Migrated\\.$", calls: [handoff("The database moved.")], answer: "Done." },
    { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
    { system: "You are migrator,", match: "^Continue the task\\.$", hold: "go-migrator", calls: [handoff("Migrated.")], answer: "Done." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
  await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  const alone = await w.sous("stop", helper.id);
  assert.equal(alone.code, 0, alone.stdout + alone.stderr);
  await turnOn(w, STOPPED);
  const first = recordOf(w, helper.id).endedAt;
  assert.equal(recordOf(w, id).helpers![0]!.delivered, first, "the stop alone went to the agent");
  const back = await w.sous("resume", helper.id);
  assert.equal(back.code, 0, back.stdout + back.stderr);
  // The fake logs a turn when it ends, so the held turn shows as the member running.
  await w.until("the migrator to work again", () => readMembers(runOf(w, helper.id)).migrator?.running === true);
  release(w, "go-agent");
  await w.until("the agent to wait for its resumed helper", () => readMembers(runOf(w, id)).agent?.waits === true);

  await killByHand(w, helper.id);
  assert.notEqual(recordOf(w, helper.id).endedAt, first);
  assert.equal(recordOf(w, id).helpers![0]!.delivered, first, "the stop by hand went to nobody");
  await stillWaits(w, id, ["Migrate the database.", STOPPED]);

  release(w, "go-migrator");
  const resumed = await w.sous("resume", helper.id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout, "The database moved.\n");
  assert.deepEqual(turnsOf(w.turns(), "agent").map(promptOf), ["Migrate the database.", STOPPED, "Migrated."]);
});
