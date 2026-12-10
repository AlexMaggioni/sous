// sous wait on a run's tree, section 5.8 of docs/features/dynamic-workflows/DESIGN.md. It exits 3
// as soon as a question waits for the person anywhere in the tree, also while the run runs: the top
// run's own question while a helper is pending, or an approval in a helper at any depth. A helper's
// other questions go to its starter, so they make sous wait go on waiting.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readMessages } from "../src/store.js";
import { handoff, recordOf, runOf, start, startCall, startedHelper, turnsOf, workflowText, world, type FakeRule, type World } from "./helpers/world.js";

/** A migrator whose turn holds until the world ends, so it stays pending. */
const BUSY: FakeRule = { system: "You are migrator,", match: "^Move the tables\\.$", hold: "never-made", answer: "Moving." };

/** The agent starts the migrator, then asks the person in the same turn. */
const ASK_WHILE_HELPED: FakeRule = {
  system: "You are agent,",
  match: "^Migrate the database\\.$",
  calls: [startCall({ name: "migrator", prompt: "Move the tables." }), handoff("Postgres or MySQL?", "person")],
  answer: "Asked.",
};

/** The id of the run's first helper, once its record is there. */
const helperId = async (w: World, id: string) => (await startedHelper(w, id)).id;

const json = (stdout: string) => JSON.parse(stdout) as Record<string, unknown>;

/** A workflow whose reviewer hands its draft to the person on a route that needs approval. */
const REVIEW = workflowText(["team:", "  reviewer:", "    to:", "      person: { approval: true }", "      done: {}"], "Review the change.");

/** The reviewer hands its draft to the person. */
const DRAFT: FakeRule = { system: "You are reviewer,", match: "^Review the change\\.$", calls: [handoff("Draft: the change is safe.", "person")], answer: "Asked." };

test("sous wait exits 3 when the top run asks the person while its helper is pending", async (t) => {
  const w = world(t, [ASK_WHILE_HELPED, BUSY]);
  const id = await start(w, "Migrate the database.");
  await w.until("the agent's question", () => readMessages(runOf(w, id)).some((m) => m.to === "person"));
  await helperId(w, id);

  const waited = await w.sousWith({ timeoutMs: 20_000 }, "wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(json(waited.stdout), { id, status: "running", question: "Postgres or MySQL?" });
  const text = await w.sousWith({ timeoutMs: 20_000 }, "wait", id);
  assert.equal(text.code, 3, text.stdout + text.stderr);
  assert.equal(text.stdout.trim(), "Postgres or MySQL?");
});

test("sous run --wait exits 3 when the top run asks the person while its helper is pending", async (t) => {
  const w = world(t, [ASK_WHILE_HELPED, BUSY]);
  const ran = await w.sousWith({ timeoutMs: 20_000 }, "run", "--wait", "--json", "Migrate the database.");
  assert.equal(ran.code, 3, ran.stdout + ran.stderr);
  const { id, ...rest } = json(ran.stdout);
  assert.deepEqual(rest, { status: "running", question: "Postgres or MySQL?" });
  assert.equal(recordOf(w, id as string).helpers?.length, 1);
});

test("sous wait exits 3 when a helper waits for the person's approval, and names the helper", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship the release\\.$", calls: [startCall({ name: "review" })], answer: "Started a review." },
    DRAFT,
  ]);
  w.workflow("review", REVIEW);
  const id = await start(w, "Ship the release.");
  const helper = await helperId(w, id);
  await w.until("the review to wait for the person", () => recordOf(w, helper).status === "waiting");

  const waited = await w.sousWith({ timeoutMs: 20_000 }, "wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(json(waited.stdout), { id, status: "running", question: "Draft: the change is safe.", approval: true, helper });
  const text = await w.sousWith({ timeoutMs: 20_000 }, "wait", id);
  assert.equal(text.code, 3, text.stdout + text.stderr);
  assert.equal(text.stdout.trim(), "Draft: the change is safe.");
  assert.equal(text.stderr.trim(), `It is in run ${helper}, a helper of run ${id}, which still runs.`);
});

test("sous wait exits 3 when a helper of a helper waits for the person's approval, and names that helper", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Ship the release\\.$", calls: [startCall({ name: "check" })], answer: "Started a check." },
    { system: "You are checker,", match: "^Check the change\\.$", calls: [startCall({ name: "review" })], answer: "Started a review." },
    DRAFT,
  ]);
  w.workflow("check", workflowText(["team:", "  checker:", "    to:", "      done: {}"], "Check the change."));
  w.workflow("review", REVIEW);
  const id = await start(w, "Ship the release.");
  const check = await helperId(w, id);
  const review = await helperId(w, check);
  await w.until("the review to wait for the person", () => recordOf(w, review).status === "waiting");

  const waited = await w.sousWith({ timeoutMs: 20_000 }, "wait", id, "--json");
  assert.equal(waited.code, 3, waited.stdout + waited.stderr);
  assert.deepEqual(json(waited.stdout), { id, status: "running", question: "Draft: the change is safe.", approval: true, helper: review });
});

test("sous wait goes on waiting while a helper's question waits for its starter", async (t) => {
  const w = world(t, [
    { system: "You are agent,", match: "^Migrate the database\\.$", calls: [startCall({ name: "migrator", prompt: "Move the tables." })], answer: "Started a migrator." },
    { system: "You are agent,", match: "^Which database\\?$", answer: "Thinking it over." },
    { system: "You are migrator,", match: "^Move the tables\\.$", calls: [handoff("Which database?", "person")], answer: "Asked." },
  ]);
  const id = await start(w, "Migrate the database.");
  const helper = await helperId(w, id);
  await w.until("the migrator's question", () => turnsOf(w.turns(), "migrator").length > 0 && recordOf(w, helper).status === "waiting");

  const waited = await w.sous("wait", id, "--json", "--timeout", "2");
  assert.equal(waited.code, 5, waited.stdout + waited.stderr);
  assert.deepEqual(json(waited.stdout), { id, status: "running" });
});
