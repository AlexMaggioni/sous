import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import { readActions, type Who } from "../../../src/runs/actions.js";
import { createRun, InputProblems } from "../../../src/runs/launch.js";
import { runItems } from "../../../src/runs/records.js";
import { itemsFile } from "../../../src/runs/store.js";
import { listRuns, rerunRun, resumeRun } from "../../../src/runs/run.js";
import { claimItem } from "../../../src/runs/triggers/start.js";
import { readClaim } from "../../../src/runs/triggers/items.js";
import { PERSON } from "../../../src/testing.js";
import { triggerHome } from "../../helpers/triggers.js";

// Every start of a workflow with meta.on carries an event, and goes through the claim of its item.
// A trigger starts only the run its claim names, the person's start makes the claim or joins it,
// and nobody else starts one.

const AGENT: Who = { by: "agent", through: { kind: "agent", program: "claude" } };
const event = (id: number, extra: Record<string, unknown> = {}) => ({
  id: `world-${id}-matched-1`,
  key: `world/item/${id}`,
  kind: "matched",
  at: "2026-11-26T10:00:01.000Z",
  url: `https://world.test/items/${id}`,
  actor: { name: "me", trust: "self" },
  item: { id },
  text: { title: `item ${id}` },
  ...extra,
});

describe("the claim rule of createRun", () => {
  it("lets the person start an item by hand: the run makes the claim, and a second start joins it", () => {
    const h = triggerHome();
    const first = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } });
    assert.deepEqual(first.event, { key: "world/item/1", url: "https://world.test/items/1" });
    const claim = readClaim(h.paths, "world/item/1")!;
    assert.equal(claim.runId, first.runId);
    assert.deepEqual(claim.by, { kind: "person" });
    assert.equal(claim.state, "started");
    assert.ok(readActions(h.paths).some((action) => action.act === "item-start" && action.key === "world/item/1" && action.runId === first.runId));
    const second = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } });
    assert.deepEqual(readClaim(h.paths, "world/item/1")!.again.map((entry) => entry.runId), [second.runId]);
    assert.equal(readClaim(h.paths, "world/item/1")!.runId, first.runId, "the first run keeps the claim");
  });

  it("refuses an agent, a schedule and a step of a run, and writes nothing", () => {
    const h = triggerHome();
    const others: Who[] = [AGENT, { by: "sous", through: { kind: "schedule", schedule: "nightly" } }, { by: "agent", through: { kind: "run", runId: "r1" } }];
    for (const who of others) {
      assert.throws(() => createRun(h.paths, { who, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } }), { code: "needs_person" });
      // A key where the event goes, or no event, gets the same refusal, and no hint on how to write one.
      assert.throws(() => createRun(h.paths, { who, workflow: "fix", projectDir: h.projectDir, inputs: { event: "world/item/1" } }), { code: "needs_person" });
      assert.throws(() => createRun(h.paths, { who, workflow: "fix", projectDir: h.projectDir, inputs: {} }), { code: "needs_person" });
    }
    assert.equal(readClaim(h.paths, "world/item/1"), undefined);
    assert.deepEqual(listRuns(h.paths), []);
  });

  it("refuses a start with no event, or a bad one, before anything is written", () => {
    const h = triggerHome();
    assert.throws(() => createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: {} }), (error: Error) => error instanceof InputProblems && /missing input --event/.test(error.message));
    assert.throws(() => createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1, { key: "has spaces" }) } }), (error: Error) => error instanceof InputProblems && /--event: the event's key/.test(error.message));
    assert.deepEqual(listRuns(h.paths), []);
  });

  it("refuses a trigger's start that its claim does not name, and a run id from anyone else", () => {
    const h = triggerHome();
    const trigger: Who = { by: "sous", through: { kind: "trigger", trigger: "fix-0000" } };
    assert.throws(() => createRun(h.paths, { who: trigger, runId: "20261126-100000-abcd", workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } }), /has no waiting claim on world\/item\/1/);
    assert.throws(() => createRun(h.paths, { who: PERSON, runId: "20261126-100000-abcd", workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } }), /gives its own run id only for a trigger's claim/);
    assert.deepEqual(listRuns(h.paths), []);
  });

  it("lets the person's rerun join the claim, and refuses an agent's", () => {
    const h = triggerHome();
    const first = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) } });
    const again = rerunRun(h.paths, h.launch, first.runId, { place: "none", who: PERSON });
    assert.deepEqual(readClaim(h.paths, "world/item/1")!.again.map((entry) => entry.runId), [again.runId]);
    assert.throws(() => rerunRun(h.paths, h.launch, first.runId, { place: "none", who: AGENT }), { code: "needs_person" });
  });

  it("keeps an event run's questions for people, and its work out of the project folder", () => {
    const h = triggerHome();
    const start = (extra: Record<string, unknown>) => createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) }, ...extra });
    assert.throws(() => start({ letAgentAnswer: true }), { code: "needs_person", message: /so only the person answers its questions/ });
    assert.throws(() => start({ place: "folder" }), { code: "workflow_invalid", message: /works in the project folder/ });
    const run = start({});
    assert.throws(() => resumeRun(h.paths, h.launch, run.runId, PERSON, { letAgentAnswer: { command: "sous resume" } }), { code: "needs_person" });
  });

  it("lets sous check --dry-run run the workflow with an event and no claim", () => {
    const h = triggerHome();
    const run = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: event(1) }, origin: "check" });
    assert.equal(run.event, undefined);
    assert.equal(readClaim(h.paths, "world/item/1"), undefined);
  });
});

describe("sous item claim", () => {
  const run = (runId: string): Who => ({ by: "agent", through: { kind: "run", runId } });

  it("gives the item to the first run that claims it, and item_taken to the next", () => {
    const h = triggerHome();
    const claim = claimItem(h.paths, "linear/issue/ENG-1", run("r1"), "https://linear.test/ENG-1");
    assert.equal(claim.runId, "r1");
    assert.deepEqual(claim.by, { kind: "run", runId: "r1" });
    assert.equal(claimItem(h.paths, "linear/issue/ENG-1", run("r1")).runId, "r1", "the run that holds it gets it again");
    assert.throws(() => claimItem(h.paths, "linear/issue/ENG-1", run("r2")), { code: "item_taken", message: /claimed by run r1/ });
    assert.ok(readActions(h.paths).some((action) => action.act === "item-claim" && action.key === "linear/issue/ENG-1"));
  });

  it("lets the person claim an item with no run, so no trigger starts it", () => {
    const h = triggerHome();
    const claim = claimItem(h.paths, "world/item/9", PERSON);
    assert.equal(claim.state, "skipped");
    assert.equal(claim.runId, "");
    assert.throws(() => claimItem(h.paths, "world/item/9", run("r1")), { code: "item_taken", message: /claimed by the person/ });
  });

  it("refuses an agent outside a run, and a key the sources never build", () => {
    const h = triggerHome();
    assert.throws(() => claimItem(h.paths, "world/item/1", AGENT), { code: "needs_person" });
    assert.throws(() => claimItem(h.paths, "has spaces", run("r1")), { code: "workflow_invalid" });
  });

  it("refuses a SOUS_RUN_ID that is not a run id, and writes no claim and no file outside the records", () => {
    const h = triggerHome();
    const before = readdirSync(dirname(h.paths.records)).sort();
    assert.throws(() => claimItem(h.paths, "world/item/1", run("../escape")), { code: "no_such_run" });
    assert.equal(readClaim(h.paths, "world/item/1"), undefined);
    assert.deepEqual(readdirSync(dirname(h.paths.records)).sort(), before);
  });

  it("notes the key beside the run's record before the claim, once", () => {
    const h = triggerHome();
    claimItem(h.paths, "world/item/1", run("r1"));
    claimItem(h.paths, "world/item/1", run("r1"));
    claimItem(h.paths, "world/item/2", run("r1"));
    assert.deepEqual(runItems(h.paths, { runId: "r1" }), ["world/item/1", "world/item/2"]);
    assert.equal(readFileSync(itemsFile(h.paths, "r1"), "utf8").trim().split("\n").length, 2);
  });
});
