// Questions up, section 5.5 of docs/features/dynamic-workflows/DESIGN.md. A helper's handoff to the
// person goes to the member that started it, unless its route needs approval. The question stays in
// the helper's thread, and the starter's worker sends it on once, as a message from the helper's
// name with `by` set to the helper's run and the member that asks. The starter answers with sous
// tell, which writes into the helper's thread and starts the helper's worker. A helper run has no
// overseer of its own, and a hands-off starter's result carries the notes.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readMembers, readMessages, readThread } from "../src/store.js";
import { alive, handoff, holdLock, promptOf, recordOf, runOf, start, startCall, startedHelper, turnsOf, world, type FakeRule, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** The reply to a helper's handoff to the person, when the member agent started it. */
const TO_STARTER = "Handed to agent, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt.";

/** The agent starts the helper migrator. */
const START_MIGRATOR: FakeRule = { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." };

/** The migrator asks which database, once the file `hold` exists. */
const ask = (hold: string): FakeRule => ({ system: "You are migrator,", match: "^Move the tables\\.$", hold, calls: [handoff("Which database?", "person")], answer: "Asked." });

/** The migrator hands its result to done once it is told the database. */
const MIGRATE: FakeRule = { system: "You are migrator,", match: "^Use Postgres\\.$", calls: [handoff("Migrated to Postgres.")], answer: "Done." };

/** The agent ends the run with the migrator's result. */
const FINISH: FakeRule = { system: "You are agent,", match: "^Migrated to Postgres\\.$", calls: [handoff("The database is on Postgres.")], answer: "Done." };

/** The messages in the starter's thread from the helper migrator. */
const fromMigrator = (w: World, id: string) => readMessages(runOf(w, id)).filter((m) => m.from === "migrator");

/** The agent's turns whose prompt is the migrator's question. */
const questionTurns = (w: World) => turnsOf(w.turns(), "agent").filter((turn) => promptOf(turn) === "Which database?");

/** Waits `ms`, so the starter's loop passes a few times. */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a helper's question goes to the member that started it, once, and that member's tell answers it and restarts the helper", async (t) => {
  const w = world(t, [
    // An overseer that answered the helper would send MySQL.
    { system: "You are overseer,", calls: [handoff("Use MySQL.")], answer: "Answered." },
    { ...START_MIGRATOR, calls: [startCall({ name: "migrator", prompt: "Move the tables.", place: "worktree" })] },
    ask("ask"),
  ]);
  w.agent("lead", "You oversee the team and answer its questions.\n");
  const id = await start(w, "Migrate the database.", "--overseer", "lead");
  const helper = await startedHelper(w, id);
  w.rules([
    { system: "You are overseer,", calls: [handoff("Use MySQL.")], answer: "Answered." },
    { system: "You are agent,", match: "^Which database\\?$", run: `sous tell ${helper.id} "Use Postgres."`, answer: "Told the migrator." },
    FINISH,
    ask("ask"),
    MIGRATE,
  ]);
  writeFileSync(join(w.dir, "ask"), "");

  await w.until("the migrator's question", () => turnsOf(w.turns(), "migrator").length > 0);
  const [asking] = turnsOf(w.turns(), "migrator");
  assert.equal(asking!.calls![0]!.reply!.text, TO_STARTER, "the helper reads that its starter answers");
  const child = recordOf(w, helper.id);
  assert.equal(typeof child.branch, "string", "the migrator works in a worktree of its own");
  assert.ok(asking!.system!.includes("\n- person, to ask. In this helper run your question goes to agent, which started it.\n"), asking!.system!);
  assert.ok(
    asking!.system!.includes(`\nYou work in a worktree of your own, on the branch ${child.branch}. Commit your work there before you hand to done, since agent takes it from the branch.\n`),
    asking!.system!,
  );
  assert.equal(child.overseer, undefined, "a helper run has no overseer of its own");
  assert.equal(Object.hasOwn(child.team.members, "overseer"), false);

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The database is on Postgres.");

  const [lead] = turnsOf(w.turns(), "agent");
  assert.ok(
    lead!.system!.includes(
      `\nFor a side task, start a helper with the tool mcp__sous__start(name, prompt). name is a saved workflow, an agent, the path of a workflow file, or a name of your choosing for a plain session. The tool answers at once with the helper's name and run id. The helper's result and its questions come to you as messages from it. To wait for them, end your turn without a handoff. \`sous status --tree ${id}\` lists your helpers, and the sous skill says how to choose and lead them.\n`,
    ),
    lead!.system!,
  );
  assert.deepEqual(
    fromMigrator(w, id).map((m) => [m.to, m.text, m.by]),
    [
      ["agent", "Which database?", { run: helper.id, member: "migrator" }],
      ["agent", "Migrated to Postgres.", undefined],
    ],
    "the question went to agent once, with who asked it, then the result",
  );
  assert.equal(questionTurns(w).length, 1);
  assert.equal(turnsOf(w.turns(), "overseer").length, 0, "the overseer answered nothing");

  const helperThread = readMessages(runOf(w, helper.id));
  const question = helperThread.find((m) => m.from === "migrator" && m.to === "person");
  assert.equal(question?.text, "Which database?", "the question stays in the helper's thread, to the person");
  assert.equal(question.read, true, "the agent's tell answered it");
  assert.equal(recordOf(w, id).helpers![0]!.asked, question.seq);
  const told = helperThread.find((m) => m.from === "person" && m.text === "Use Postgres.");
  assert.deepEqual(told?.by, { run: id, member: "agent" }, "the tell names the member that sent it");

  const migrator = turnsOf(w.turns(), "migrator");
  assert.equal(migrator.length, 2, "the tell started the helper again");
  assert.equal(promptOf(migrator[1]!), "Use Postgres.");
  // Claude Code gets the note as a text of its own, with a blank line after it.
  assert.equal(migrator[1]!.texts?.[0], "The message below is from agent, which started this run.\n\n");
});

test("a helper's question reaches its starter once when the starter's worker is killed after any of its saves", async (t) => {
  for (let save = 1; ; save++) {
    assert.ok(save <= 8, "the worker sends the question on within eight saves of run.json");
    const w = world(t, [
      START_MIGRATOR,
      { system: "You are agent,", match: "^Which database\\?$", answer: "Thinking it over." },
      { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." },
      { system: "You are migrator,", match: "^Continue the task\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
    ]);
    const id = await start(w, "Migrate the database.");
    const helper = await startedHelper(w, id);
    await w.until("the migrator to read its task", () => readMessages(runOf(w, helper.id))[0]?.read === true);
    await w.until("the agent to wait for its helper", () => readMembers(runOf(w, id)).agent?.waits === true);
    const stopped = await w.sous("stop", id);
    assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);

    const env = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${KILLER}`.trim(), SOUS_TEST_KILL_AFTER_SAVE: String(save), SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_RUN: id };
    const resumed = await w.sousWith({ env }, "resume", id);
    assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
    const worker = recordOf(w, id).pid!;
    await w.until(`the starter's worker to be killed after save ${save}`, () => !alive(worker), 20_000);
    const asked = recordOf(w, id).helpers![0]!.asked;
    t.diagnostic(`killed after save ${save}: asked ${asked}`);

    const again = await w.sous("resume", id);
    assert.equal(again.code, 0, again.stdout + again.stderr);
    await w.until("the agent's turn on the question", () => questionTurns(w).length > 0, 20_000);
    await pause(1000);
    assert.deepEqual(
      fromMigrator(w, id).map((m) => m.text),
      ["Which database?"],
      `killed after save ${save}`,
    );
    assert.equal(questionTurns(w).length, 1, `killed after save ${save}`);
    w.close();
    // The kills before this one covered each save up to the one that sent the question on.
    if (asked !== undefined) break;
  }
});

test("a helper's handoff on a route that needs approval waits for the person, and nothing goes to its starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship the release\\.$", calls: [startCall({ name: "review" })], answer: "Started a review." },
    { system: "You are agent,", match: "^Reviewed\\.$", calls: [handoff("Shipped.")], answer: "Done." },
    { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Draft: the change is safe.", "person")], answer: "Asked." },
    { system: "You are reviewer,", match: "^Approved\\.$", calls: [handoff("Reviewed.", "done")], answer: "Done." },
  ]);
  w.workflow("review", ["---", "team:", "  reviewer:", "    to:", "      person: { approval: true }", "      done: {}", "---", "Review the change.", ""].join("\n"));
  const id = await start(w, "Ship the release.");
  const helper = await startedHelper(w, id);
  await w.until("the review to wait for the person", () => recordOf(w, helper.id).status === "waiting");
  const [asking] = turnsOf(w.turns(), "reviewer");
  assert.equal(asking!.calls![0]!.reply!.text, "Handed to the person for approval. End your turn now. Their answer comes as your next prompt.");
  assert.ok(asking!.system!.includes("- person, to ask the person who started the run. The person must approve what you hand there"), asking!.system!);
  assert.ok(!asking!.system!.includes("your question goes to"), "a route that needs approval does not send the question to the starter");
  await pause(1000);
  assert.equal(
    readMessages(runOf(w, id)).some((m) => m.from === "review"),
    false,
    "the approval stays with the person",
  );
  assert.equal(recordOf(w, id).helpers![0]!.asked, undefined);

  const approved = await w.sous("approve", helper.id);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Shipped.");
});

test("a question the person answered first is not sent on to the starter", async (t) => {
  const w = world(t, [START_MIGRATOR, ask("ask"), MIGRATE, FINISH]);
  const id = await start(w, "Migrate the database.");
  const helper = await startedHelper(w, id);
  await w.until("the agent to wait for its helper", () => turnsOf(w.turns(), "agent").length === 1 && recordOf(w, helper.id).status === "running");
  const run = runOf(w, id);
  const worker = recordOf(w, id).pid!;
  // The starter's worker sees the question and then waits for this lock, while the person answers.
  const release = await holdLock(t, w, id);
  writeFileSync(join(w.dir, "ask"), "");
  await w.until("the helper to wait with its question", () => recordOf(w, helper.id).status === "waiting");
  await w.until("the starter's worker to wait for the lock to send the question on", () => existsSync(join(run.dir, `lock.${worker}.tmp`)), 5_000);
  const told = await w.sous("tell", helper.id, "Use Postgres.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  release();

  const ended = await w.sous("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "The database is on Postgres.");
  const [asking] = turnsOf(w.turns(), "migrator");
  assert.equal(asking!.calls![0]!.reply!.text, TO_STARTER);
  assert.deepEqual(
    fromMigrator(w, id).map((m) => m.text),
    ["Migrated to Postgres."],
    "only the result reached the starter",
  );
  assert.equal(questionTurns(w).length, 0);
  assert.equal(recordOf(w, id).helpers![0]!.asked, undefined);
});

test("a hands-off starter gets its helper's question, and its result carries the notes", async (t) => {
  const w = world(t, [START_MIGRATOR, ask("ask")]);
  const id = await start(w, "Migrate the database.", "--hands-off");
  const helper = await startedHelper(w, id);
  w.rules([{ system: "You are agent,", match: "^Which database\\?$", run: `sous tell ${helper.id} "Use Postgres."`, answer: "Told the migrator." }, FINISH, ask("ask"), MIGRATE]);
  writeFileSync(join(w.dir, "ask"), "");

  await w.until("the migrator's question", () => turnsOf(w.turns(), "migrator").length > 0);
  const [asking] = turnsOf(w.turns(), "migrator");
  assert.equal(asking!.calls![0]!.reply!.text, TO_STARTER, "the helper's question goes to its starter, not to nobody");
  assert.equal(recordOf(w, helper.id).handsOff, true, "the helper keeps its starter's hands-off");
  assert.doesNotMatch(asking!.system!, /worktree of your own/, "a helper in its starter's folder has no worktree line");

  const ended = await w.sous("wait", id, "--json");
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  const { result } = JSON.parse(ended.stdout) as { result: string };
  assert.ok(result.startsWith("The database is on Postgres.\n\nNotes:\n"), result);
  assert.deepEqual(
    readThread(runOf(w, id)).flatMap((item) => ("nobody" in item ? [[item.from, item.nobody]] : [])),
    [["migrator", "Which database?"]],
    "the starter's thread records that nobody answered the question in the person's place",
  );
  assert.equal(questionTurns(w).length, 1);
});
