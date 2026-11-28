import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord } from "../../../src/runs/records.js";
import { createRun } from "../../../src/runs/launch.js";
import { removeRun } from "../../../src/runs/remove.js";
import { pruneRuns, rerunRun, resumeRun, startRun, stopRun } from "../../../src/runs/run.js";
import { tick } from "../../../src/runs/service.js";
import { readClaim } from "../../../src/runs/triggers/items.js";
import { turnOff } from "../../../src/runs/triggers/registry.js";
import { claimItem } from "../../../src/runs/triggers/start.js";
import { PERSON, plantState } from "../../../src/testing.js";
import { triggerHome, type TriggerHome } from "../../helpers/triggers.js";

// A crash can cut a round off after it marked a claim launching and before the launch, and can
// cut a run off while it works. Neither gives an item a second run: a start by hand, a stop and a
// turn-off each see the launch that never happened, and a removed rerun still counts as the
// newest run of its item.

const key = "world/item/1";
const cutLaunch = (at: string) => {
  if (at === "launch") throw new Error("cut");
};
const starts = (h: TriggerHome) => h.launched.filter((line) => line.startsWith("start "));

async function cutOff(h: TriggerHome): Promise<string> {
  await h.on();
  h.w.touch(1, { open: true });
  await assert.rejects(h.round({ cut: cutLaunch }));
  const claim = readClaim(h.paths, key)!;
  assert.equal(claim.state, "claimed");
  assert.ok(claim.launchingAt, "the round marked the claim launching");
  assert.deepEqual(h.launched, [], "the crash came before the launch");
  return claim.runId;
}

describe("a launch a crash cut off", () => {
  it("gives way to the person's start by hand, at once, and the round launches nothing", async () => {
    const h = triggerHome();
    const runId = await cutOff(h);
    const mine = startRun(h.paths, h.launch, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: readClaim(h.paths, key)!.event } });
    const claim = readClaim(h.paths, key)!;
    assert.equal(claim.state, "skipped");
    assert.match(claim.why ?? "", /started run .* by hand/);
    h.wait(3_600_000);
    await h.round();
    assert.deepEqual(starts(h), [`start ${mine.runId}`], `the claim's run ${runId} never launched`);
  });

  it("stops for sous stop, which says it stopped, and the round launches nothing", async () => {
    const h = triggerHome();
    const runId = await cutOff(h);
    assert.equal(stopRun(h.paths, runId, PERSON).outcome, "stopped");
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
    h.wait(3_600_000);
    await h.round();
    assert.deepEqual(h.launched, []);
  });

  it("is skipped by sous trigger off, and the round launches nothing", async () => {
    const h = triggerHome();
    await cutOff(h);
    const off = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON, now: h.now() });
    assert.deepEqual(off.skipped, [key]);
    h.wait(3_600_000);
    await h.round();
    assert.deepEqual(h.launched, []);
  });

  it("still launches on the next round when nobody stepped in", async () => {
    const h = triggerHome();
    const runId = await cutOff(h);
    h.wait(3_600_000);
    await h.round();
    assert.deepEqual(h.launched, [`start ${runId}`]);
  });
});

describe("a run the person replaced", () => {
  const cutOffWhileRunning = async (h: TriggerHome) => {
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    const first = readClaim(h.paths, key)!.runId;
    const at = new Date().toISOString();
    const script = readFileSync(loadRecord(h.paths, first)!.file, "utf8");
    plantState(h.paths, { runId: first, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script });
    const again = rerunRun(h.paths, h.launch, first, { place: "none", who: PERSON }).runId;
    plantState(h.paths, { runId: again, status: "completed", startedAt: at, updatedAt: at, completedAt: at, agents: [], logs: [], phases: [], script });
    return { first, again, at };
  };

  it("stays refused after sous remove takes the rerun away", async () => {
    const h = triggerHome();
    const { first, again } = await cutOffWhileRunning(h);
    removeRun(h.paths, again, PERSON);
    assert.equal(loadRecord(h.paths, again), undefined);
    assert.ok(readClaim(h.paths, key)!.again.find((entry) => entry.runId === again)?.removedAt, "the claim marks the removed run");
    tick(h.paths, h.launch, { now: new Date(), log: () => {}, notify: h.tell });
    assert.ok(!h.launched.includes(`resume ${first}`), "the service did not resume the replaced run");
    assert.throws(() => resumeRun(h.paths, h.launch, first, PERSON, { choice: "same" }), { code: "item_taken" });
  });

  it("stays refused after sous prune takes the rerun away", async () => {
    const h = triggerHome();
    const { first, again } = await cutOffWhileRunning(h);
    assert.deepEqual(pruneRuns(h.paths, 0, PERSON, new Date(Date.now() + 86_400_000)), [again]);
    tick(h.paths, h.launch, { now: new Date(), log: () => {}, notify: h.tell });
    assert.ok(!h.launched.includes(`resume ${first}`), "the service did not resume the replaced run");
    assert.throws(() => resumeRun(h.paths, h.launch, first, PERSON, { choice: "same" }), { code: "item_taken" });
  });
});

describe("a run that holds its item through sous item claim", () => {
  const event = { id: "world-1-matched-1", key, kind: "matched", at: "2026-11-26T10:00:01.000Z", actor: { name: "me", trust: "self" }, item: { id: 1 }, text: { title: "item 1" } };
  const scanRun = (h: TriggerHome) => {
    writeFileSync(join(h.projectDir, ".sous", "workflows", "scan.js"), "export const meta = { name: 'scan', description: 'finds items', place: 'none' }\nreturn 'ok'\n");
    const runId = createRun(h.paths, { who: PERSON, workflow: "scan", projectDir: h.projectDir, inputs: {} }).runId;
    claimItem(h.paths, key, { by: "agent", through: { kind: "run", runId } });
    const past = new Date(Date.now() - 3 * 3_600_000).toISOString();
    plantState(h.paths, { runId, status: "paused", pauseReason: "usage_limit", pausedAt: past, resetAt: past, startedAt: past, updatedAt: past, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, runId)!.file, "utf8") });
    return runId;
  };
  const resumes = (h: TriggerHome, runId: string) => {
    tick(h.paths, h.launch, { now: new Date(), log: () => {}, notify: h.tell });
    return h.launched.includes(`resume ${runId}`);
  };

  it("resumes after its usage limit when nobody else works on the item", () => {
    const h = triggerHome();
    const scan = scanRun(h);
    assert.equal(resumes(h, scan), true);
  });

  it("does not resume beside the run the person started on the item by hand", () => {
    const h = triggerHome();
    const scan = scanRun(h);
    const mine = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event } }).runId;
    assert.equal(resumes(h, scan), false, `the service resumed ${scan} beside ${mine}`);
    assert.throws(() => resumeRun(h.paths, h.launch, scan, PERSON, { choice: "same" }), { code: "item_taken" });
  });

  it("does not resume beside its rerun that claimed the item, also once the rerun is removed", () => {
    const h = triggerHome();
    const scan = scanRun(h);
    const again = rerunRun(h.paths, h.launch, scan, { place: "none", who: PERSON }).runId;
    claimItem(h.paths, key, { by: "agent", through: { kind: "run", runId: again } });
    assert.throws(() => resumeRun(h.paths, h.launch, scan, PERSON, { choice: "same" }), { code: "item_taken" });
    const at = new Date().toISOString();
    plantState(h.paths, { runId: again, status: "completed", startedAt: at, updatedAt: at, completedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, again)!.file, "utf8") });
    removeRun(h.paths, again, PERSON);
    assert.equal(loadRecord(h.paths, again), undefined);
    assert.equal(resumes(h, scan), false);
    assert.throws(() => resumeRun(h.paths, h.launch, scan, PERSON, { choice: "same" }), { code: "item_taken" });
  });
});
