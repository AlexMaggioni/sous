import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { readActions, type Who } from "../../../src/runs/actions.js";
import { approveWorkflow } from "../../../src/runs/approvals.js";
import { createRun, InputProblems, type Launcher } from "../../../src/runs/launch.js";
import { loadRecord, runItems, updateRecord } from "../../../src/runs/records.js";
import { useAccount, waitingRuns } from "../../../src/runs/run-accounts.js";
import { itemsFile, readState } from "../../../src/runs/store.js";
import { listRuns, rerunRun, resumeRun, startRun } from "../../../src/runs/run.js";
import { claimItem } from "../../../src/runs/triggers/start.js";
import { readClaim } from "../../../src/runs/triggers/items.js";
import { runWorker } from "../../../src/runs/worker.js";
import type { AgentRunner } from "../../../src/steps/agent-runner.js";
import { PERSON, plantState, testHome } from "../../../src/testing.js";
import { triggerHome } from "../../helpers/triggers.js";
import { reporting } from "../../helpers/runners.js";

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

describe("the event a trigger's run gets", () => {
  it("holds the author's name as the claim does, written once", async () => {
    const h = triggerHome({ on: { from: "anyone" } });
    await h.on({ yes: true });
    h.w.touch(1, { open: true, author: "Jane Doe", trust: "member" });
    await h.round();
    const claim = readClaim(h.paths, "world/item/1")!;
    assert.equal((claim.event as { actor: { name: string } }).actor.name, "Jane%20Doe");
    const record = loadRecord(h.paths, claim.runId)!;
    assert.equal((record.args.event as { actor: { name: string } }).actor.name, "Jane%20Doe");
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

describe("a rerun of a run that claimed an item", () => {
  const key = "world/item/7";
  const scan = (end: string) => `export const meta = { name: 'scan', description: 'claims an item it found' }
await agent('claim', { label: 'claim' })
${end}`;
  const quiet = () => {};
  const recordOnly: Launcher = () => {};

  // A first run claims the item in its claim step, then fails. The person fixes the workflow.
  async function failedClaimer() {
    const { paths, projectDir } = testHome({ scan: scan("throw new Error('bug')") }, { retries: 0 });
    const holder = { runId: "" };
    const runner = {
      async run(prompt: string) {
        if (prompt === "claim") claimItem(paths, key, { by: "agent", through: { kind: "run", runId: holder.runId } });
        return `${prompt} done`;
      },
    } as unknown as AgentRunner;
    const first = createRun(paths, { who: PERSON, workflow: "scan", projectDir, inputs: {} });
    holder.runId = first.runId;
    await runWorker(first.runId, "start", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
    assert.equal(readState(paths, first.runId)?.status, "failed");
    assert.equal(readClaim(paths, key)?.runId, first.runId);
    const file = join(projectDir, ".sous", "workflows", "scan.js");
    writeFileSync(file, scan("return 'ok'"));
    approveWorkflow(paths, file, scan("return 'ok'"), PERSON);
    return { paths, first, holder, runner };
  }

  it("with --reuse joins the claim before its record is written, so the old run never resumes", async () => {
    const { paths, first, holder, runner } = await failedClaimer();
    const rerun = rerunRun(paths, recordOnly, first.runId, { place: "none", reuse: true, who: PERSON });
    assert.deepEqual(readClaim(paths, key)!.again.map((entry) => entry.runId), [rerun.runId]);
    assert.deepEqual(runItems(paths, { runId: rerun.runId }), [key]);
    holder.runId = rerun.runId;
    await runWorker(rerun.runId, "start", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
    assert.equal(readState(paths, rerun.runId)?.status, "completed");
    assert.throws(() => resumeRun(paths, recordOnly, first.runId, PERSON, { choice: "same" }), { code: "item_taken" });
  });

  it("with --reuse by anyone but the person is refused, and writes no record and no claim change", async () => {
    const { paths, first } = await failedClaimer();
    const before = listRuns(paths).length;
    const step: Who = { by: "agent", through: { kind: "run", runId: first.runId } };
    assert.throws(() => rerunRun(paths, recordOnly, first.runId, { place: "none", reuse: true, who: step }), { code: "item_taken" });
    assert.equal(listRuns(paths).length, before);
    assert.deepEqual(readClaim(paths, key)!.again, []);
    assert.equal(loadRecord(paths, first.runId)?.runId, first.runId);
  });
  it("paused at the usage limit before its claim step claims nothing after the person reruns it, so one item gets one run", async () => {
    const { paths, projectDir } = testHome({ scan: scan("return 'ok'") }, { retries: 0 });
    const holder = { runId: "" };
    const runner = {
      async run(prompt: string) {
        if (prompt === "claim") claimItem(paths, key, { by: "agent", through: { kind: "run", runId: holder.runId } });
        return `${prompt} done`;
      },
    } as unknown as AgentRunner;
    const first = createRun(paths, { who: PERSON, workflow: "scan", projectDir, inputs: {} });
    const at = new Date().toISOString();
    plantState(paths, { runId: first.runId, status: "paused", pauseReason: "usage_limit", resetHint: "Resets later", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(paths, first.runId)!.file, "utf8") });
    updateRecord(paths, first.runId, { limit: { program: "claude", account: "work", at } });
    // The person reruns it while it waits. It holds no item yet, so the rerun joins no claim.
    const rerun = rerunRun(paths, recordOnly, first.runId, { place: "none", who: PERSON });
    // The old run may still resume, and its claim step reaches the item first.
    holder.runId = first.runId;
    await runWorker(first.runId, "resume", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
    assert.notEqual(readState(paths, first.runId)?.status, "completed", "the old run's claim step is refused");
    assert.equal(readClaim(paths, key), undefined, "and it writes no claim");
    holder.runId = rerun.runId;
    await runWorker(rerun.runId, "start", { paths, inner: reporting(runner), pollMs: 20, log: quiet });
    assert.equal(readState(paths, rerun.runId)?.status, "completed");
    assert.equal(readClaim(paths, key)?.runId, rerun.runId, "the rerun holds the item alone");
    assert.deepEqual(readClaim(paths, key)?.again, []);
  });

  it("an agent's rerun leaves the old run's claims as they were", async () => {
    const { paths, projectDir } = testHome({ scan: scan("return 'ok'") }, { retries: 0 });
    const first = createRun(paths, { who: PERSON, workflow: "scan", projectDir, inputs: {} });
    const step: Who = { by: "agent", through: { kind: "run", runId: first.runId } };
    rerunRun(paths, recordOnly, first.runId, { place: "none", who: AGENT });
    assert.equal(claimItem(paths, key, step).runId, first.runId, "only the person's rerun takes the item from it");
  });
});

describe("a run that a later run replaced on its item", () => {
  // A trigger's run hits the usage limit of account work, and the person reruns it meanwhile.
  async function replacedAtLimit() {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    const first = readClaim(h.paths, "world/item/1")!.runId;
    const at = new Date().toISOString();
    plantState(h.paths, { runId: first, status: "paused", pauseReason: "usage_limit", resetHint: "Resets later", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, first)!.file, "utf8") });
    updateRecord(h.paths, first, { limit: { program: "claude", account: "work", at } });
    const again = rerunRun(h.paths, h.launch, first, { place: "none", who: PERSON }).runId;
    h.launched.length = 0;
    return { h, first, again };
  }

  it("is not resumed or listed by sous account use", async () => {
    const { h, first } = await replacedAtLimit();
    assert.equal(waitingRuns(h.paths).some((run) => run.runId === first), false);
    const used = useAccount(h.paths, "default", h.launch, PERSON);
    assert.deepEqual(h.launched, []);
    assert.deepEqual(used.moved, []);
  });

  it("is refused by its worker on a resume, whatever launched it, and stays paused", async () => {
    const { h, first, again } = await replacedAtLimit();
    await assert.rejects(runWorker(first, "resume", { paths: h.paths, pollMs: 20, log: () => {} }), { code: "item_taken", message: new RegExp(again) });
    assert.equal(readState(h.paths, first)?.status, "paused");
  });

  it("is refused by its worker on a start too, before it runs a step", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    const first = readClaim(h.paths, "world/item/1")!.runId;
    // The person starts the item again by hand while the first worker loads.
    const mine = startRun(h.paths, h.launch, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: readClaim(h.paths, "world/item/1")!.event } });
    const before = JSON.stringify(readState(h.paths, first));
    await assert.rejects(runWorker(first, "start", { paths: h.paths, pollMs: 20, log: () => {} }), { code: "item_taken", message: new RegExp(`${mine.runId}.*does not start`) });
    assert.equal(JSON.stringify(readState(h.paths, first)), before, "the replaced run's state did not change");
  });
});
