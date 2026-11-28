import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadRecord, updateRecord } from "../../../src/runs/records.js";
import { createRun, type Launcher } from "../../../src/runs/launch.js";
import { removeRun } from "../../../src/runs/remove.js";
import { pruneRuns, rerunRun, resumeRun, startRun, stopRun } from "../../../src/runs/run.js";
import { bootId } from "../../../src/process-alive.js";
import { tick } from "../../../src/runs/service.js";
import { readClaim } from "../../../src/runs/triggers/items.js";
import { turnOff } from "../../../src/runs/triggers/registry.js";
import { claimItem } from "../../../src/runs/triggers/start.js";
import { approveWorkflow } from "../../../src/runs/approvals.js";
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

  it("is checked with get before the next round launches it, and skipped when the item closed meanwhile", async () => {
    const h = triggerHome();
    const runId = await cutOff(h);
    h.wait(3 * 86_400_000);
    h.w.touch(1, { open: false });
    await h.round();
    await h.round();
    assert.ok(h.w.calls().includes("get"), "the claim waited three days, and a get checked it");
    assert.deepEqual(h.launched, [], `run ${runId} never launched for an item that closed`);
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
  });
});

describe("a sous stop that lands right after the round launched the run", () => {
  it("keeps the claim skipped, so no later round launches the run again", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    // The worker never comes up, and the person's stop comes in after the launch, before the round
    // marks the claim started. Claim locks are reentrant in one process, so the launcher can stand
    // in for the other process that the stop runs in.
    let stopped = "";
    const launch: Launcher = (_paths, runId) => {
      stopped = stopRun(h.paths, runId, PERSON).outcome;
    };
    await h.round({ launch });
    assert.equal(stopped, "stopped");
    const claim = readClaim(h.paths, key)!;
    assert.equal(claim.state, "skipped", "the round's started mark does not write over the stop");
    h.wait(3_600_000);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [], "the stopped run never launches");
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
  });

  it("keeps the run stopped when a crash cut the round after the launch, and the worker died of the stop before its first state", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    // A real process stands in for the worker, so sous stop reaches it with SIGTERM.
    const worker = spawn("sleep", ["60"], { stdio: "ignore" });
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
    };
    await assert.rejects(h.round({ launch: live, cut: (at) => { if (at === "launched") throw new Error("cut"); } }));
    const runId = readClaim(h.paths, key)!.runId;
    assert.equal(readClaim(h.paths, key)!.state, "claimed");
    const exited = once(worker, "exit");
    assert.equal(stopRun(h.paths, runId, PERSON).outcome, "stopping");
    await exited;
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
    h.wait(3_600_000);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`], "the run the person stopped never launches again");
  });
});

describe("a sous stop of a started run whose worker dies before its first state", () => {
  for (const reboot of [false, true]) {
    it(`never launches the run again${reboot ? ", also after the machine went down" : ""}`, async () => {
      const h = triggerHome();
      await h.on();
      h.w.touch(1, { open: true });
      // A real process stands in for the worker, so sous stop reaches it with SIGTERM. It dies of
      // the signal before it saves a state, as a worker still loading does.
      const worker = spawn("sleep", ["60"], { stdio: "ignore" });
      const live: Launcher = (paths, runId, mode) => {
        h.launched.push(`${mode} ${runId}`);
        updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
      };
      await h.round({ launch: live });
      const runId = readClaim(h.paths, key)!.runId;
      assert.equal(readClaim(h.paths, key)!.state, "started");
      const exited = once(worker, "exit");
      assert.equal(stopRun(h.paths, runId, PERSON).outcome, "stopping");
      await exited;
      assert.ok(readClaim(h.paths, key)!.stoppedAt, "the stop left no mark on the claim");
      // After a restart the record's boot is an earlier one, as for a worker that died with the machine.
      if (reboot) updateRecord(h.paths, runId, { boot: "an-earlier-boot" });
      h.wait(3_600_000);
      await h.round();
      await h.round();
      assert.deepEqual(starts(h), [`start ${runId}`], "the run the person stopped is launched again");
      assert.equal(readClaim(h.paths, key)!.state, "started");
      assert.deepEqual(h.told.filter((line) => line.includes("did not start")), [], "the person heard that the run they stopped did not start");
    });
  }

  it("marks the claim before the signal, so a power cut between the two loses no stop", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const worker = spawn("sleep", ["60"], { stdio: "ignore" });
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
    };
    await assert.rejects(h.round({ launch: live, cut: (at) => { if (at === "launched") throw new Error("cut"); } }));
    const runId = readClaim(h.paths, key)!.runId;
    const kill = process.kill;
    // The machine goes down as sous stop sends the signal.
    process.kill = ((pid: number, signal?: string | number) => {
      if (signal === "SIGTERM") throw new Error("the machine went down");
      return kill.call(process, pid, signal);
    }) as typeof process.kill;
    try {
      assert.throws(() => stopRun(h.paths, runId, PERSON), /the machine went down/);
    } finally {
      process.kill = kill;
    }
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
    worker.kill();
    await once(worker, "exit");
    updateRecord(h.paths, runId, { boot: "an-earlier-boot" });
    h.wait(3_600_000);
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`]);
  });
});

describe("a trigger's run the person stopped, whose worker ended before it saved the stop", () => {
  it("is not resumed by the service, which saves the stop instead", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const worker = spawn("sleep", ["60"], { stdio: "ignore" });
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
    };
    await h.round({ launch: live });
    const runId = readClaim(h.paths, key)!.runId;
    const at = new Date().toISOString();
    plantState(h.paths, { runId, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, runId)!.file, "utf8") });
    const exited = once(worker, "exit");
    assert.equal(stopRun(h.paths, runId, PERSON).outcome, "stopping");
    // sleep dies of the signal at once and saves nothing, as a worker cut off mid-stop does.
    await exited;
    assert.equal(readClaim(h.paths, key)!.stoppedPid, worker.pid);
    tick(h.paths, h.launch, { now: new Date(), log: (line) => h.lines.push(line), notify: h.tell });
    assert.deepEqual(h.launched.filter((line) => line.startsWith("resume")), []);
    assert.ok(h.lines.some((line) => line.includes(`saved the stop of run ${runId}`)), h.lines.join("\n"));
    assert.equal(stopRun(h.paths, runId, PERSON).outcome, "already-ended");
  });

  it("goes on as any run after the person resumes it, since the new go has another pid", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const worker = spawn("sleep", ["60"], { stdio: "ignore" });
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
    };
    await h.round({ launch: live });
    const runId = readClaim(h.paths, key)!.runId;
    const at = new Date().toISOString();
    plantState(h.paths, { runId, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, runId)!.file, "utf8") });
    const exited = once(worker, "exit");
    stopRun(h.paths, runId, PERSON);
    await exited;
    // The person's resume launched a new worker, which a crash cut off in its turn.
    updateRecord(h.paths, runId, { pid: 999_999_999, boot: bootId() });
    tick(h.paths, h.launch, { now: new Date(), log: (line) => h.lines.push(line), notify: h.tell });
    assert.ok(!h.lines.some((line) => line.includes("saved the stop")), h.lines.join("\n"));
    assert.deepEqual(h.launched.filter((line) => line.startsWith("resume")), [`resume ${runId}`]);
  });
});

describe("a sous stop that comes while the round launches the run under the claim's lock", () => {
  it("signals the worker the launch started and marks the claim", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const worker = spawn("sleep", ["60"], { stdio: "ignore" });
    const started = join(h.paths.home, "stop-started");
    const out = join(h.paths.home, "stop-out.json");
    const child = join(import.meta.dirname, "..", "..", "fixtures", "stop-child.ts");
    let stopper: ReturnType<typeof spawn> | undefined;
    const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      stopper = spawn(process.execPath, ["--import", "tsx", child, paths.home, runId, started, out], { stdio: "inherit", env: process.env });
      for (let i = 0; i < 300 && !existsSync(started); i++) pause(100);
      assert.ok(existsSync(started), "the stop started");
      // The stop finds no worker and no state, and now waits for the claim's lock.
      pause(1500);
      updateRecord(paths, runId, { pid: worker.pid, boot: bootId() });
    };
    const exited = once(worker, "exit");
    await h.round({ launch: live });
    for (let i = 0; i < 300 && !existsSync(out); i++) await new Promise((done) => setTimeout(done, 100));
    stopper?.kill();
    const result = JSON.parse(readFileSync(out, "utf8")) as { outcome: string };
    assert.equal(result.outcome, "stopping");
    await exited;
    const claim = readClaim(h.paths, key)!;
    assert.ok(claim.state === "skipped" || claim.stoppedAt, `the claim is ${claim.state} with no stoppedAt`);
  });
});

describe("a claim that waited while the person took meta.on out of the workflow", () => {
  const withoutOn = `export const meta = ${JSON.stringify({ name: "fix", description: "the fix workflow", place: "none" })}\nreturn 'ok'\n`;

  for (const at of ["createRun", "launch"] as const) {
    it(`makes and launches no run of the trigger, cut at ${at}, and holds the claim until the next poll stops the trigger`, async () => {
      const h = triggerHome({ on: { every: "1h" } });
      await h.on();
      h.w.touch(1, { open: true });
      h.wait(3_600_000);
      await assert.rejects(h.round({ cut: (point) => { if (point === at) throw new Error("cut"); } }));
      const claim = readClaim(h.paths, key)!;
      assert.equal(claim.state, "claimed");
      // Ten minutes on, before the next poll, the person takes meta.on out and approves the text.
      const file = join(h.projectDir, ".sous", "workflows", "fix.js");
      writeFileSync(file, withoutOn);
      approveWorkflow(h.paths, file, withoutOn, PERSON);
      h.wait(600_000);
      await h.round();
      assert.deepEqual(starts(h), [], "the round launched a run of a workflow with no meta.on");
      if (at === "createRun") assert.equal(loadRecord(h.paths, claim.runId), undefined, "the round made a run of a workflow with no meta.on");
      assert.equal(readClaim(h.paths, key)!.state, "claimed");
      assert.match(readClaim(h.paths, key)!.held ?? "", /^the trigger stopped: the workflow file .* has no on entry 1 now$/);
    });
  }

  it("still joins the claim when a trigger's start reaches createRun, so the run keeps its item", async () => {
    const h = triggerHome({ on: { every: "1h" } });
    await h.on();
    h.w.touch(1, { open: true });
    h.wait(3_600_000);
    await assert.rejects(h.round({ cut: (point) => { if (point === "createRun") throw new Error("cut"); } }));
    const claim = readClaim(h.paths, key)!;
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    writeFileSync(file, withoutOn);
    approveWorkflow(h.paths, file, withoutOn, PERSON);
    const trigger = claim.by.kind === "trigger" ? claim.by.trigger : "";
    const record = createRun(h.paths, { runId: claim.runId, workflow: "fix", projectDir: h.projectDir, inputs: { event: claim.event }, origin: "event", who: { by: "sous", through: { kind: "trigger", trigger } } });
    assert.equal(record.event?.key, key, "the trigger's run has no event, so sous no longer knows it works on the item");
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

describe("a power cut after the claim said started, before the worker's first state", () => {
  // The round launched the run and marked the claim started. The worker had saved its pid, then
  // died with the machine before it saved a state. The machine comes back with a new boot.
  const cutAfterStarted = async (h: TriggerHome, boot = "an-earlier-boot") => {
    await h.on();
    h.w.touch(1, { open: true });
    const dies: Launcher = (_paths, runId, mode) => void h.launched.push(`${mode} ${runId}`);
    await h.round({ launch: dies });
    const runId = readClaim(h.paths, key)!.runId;
    assert.equal(readClaim(h.paths, key)!.state, "started");
    updateRecord(h.paths, runId, { pid: 999_999, boot });
    h.wait(3_600_000);
    return runId;
  };

  it("launches the run again with no person, and tells nobody it did not start", async () => {
    const h = triggerHome();
    const runId = await cutAfterStarted(h);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`, `start ${runId}`]);
    assert.equal(readClaim(h.paths, key)!.state, "started");
    assert.ok(!h.told.some((line) => line.includes("did not start")), JSON.stringify(h.told));
  });

  it("stops for sous stop before the next round, which launches nothing", async () => {
    const h = triggerHome();
    const runId = await cutAfterStarted(h);
    assert.equal(stopRun(h.paths, runId, PERSON).outcome, "stopped");
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`]);
  });

  it("is skipped by sous trigger off, and by the person's start by hand", async () => {
    const h = triggerHome();
    await cutAfterStarted(h);
    const off = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON, now: h.now() });
    assert.deepEqual(off.skipped, [key]);
    const g = triggerHome();
    const first = await cutAfterStarted(g);
    const mine = startRun(g.paths, g.launch, { who: PERSON, workflow: "fix", projectDir: g.projectDir, inputs: { event: readClaim(g.paths, key)!.event } });
    assert.match(readClaim(g.paths, key)!.why ?? "", /started run .* by hand/);
    await g.round();
    assert.deepEqual(starts(g), [`start ${first}`, `start ${mine.runId}`]);
  });

  it("is checked with get before it is launched again, and skipped when the item closed meanwhile", async () => {
    const h = triggerHome();
    const runId = await cutAfterStarted(h);
    h.wait(3 * 86_400_000);
    h.w.touch(1, { open: false });
    await h.round();
    await h.round();
    assert.ok(h.w.calls().includes("get"), "a get checked the claim that waited");
    assert.deepEqual(starts(h), [`start ${runId}`], "the run was not launched again");
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
  });

  it("keeps its run through sous prune, so the round launches it again", async () => {
    const h = triggerHome();
    const runId = await cutAfterStarted(h);
    assert.deepEqual(pruneRuns(h.paths, 1, PERSON, new Date(Date.now() + 2 * 86_400_000)), []);
    assert.ok(loadRecord(h.paths, runId));
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`, `start ${runId}`]);
  });

  it("is not launched again when its worker ended in this boot, and the person hears it did not start", async () => {
    const h = triggerHome();
    const runId = await cutAfterStarted(h, bootId()!);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${runId}`]);
    assert.ok(h.told.some((line) => line.includes("did not start")), JSON.stringify(h.told));
  });
});

describe("a launcher that writes a live worker's pid before it returns, as the real one does", () => {
  const key = "world/item/1";
  async function launchedLive() {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const live: Launcher = (paths, runId, mode) => {
      h.launched.push(`${mode} ${runId}`);
      updateRecord(paths, runId, { pid: process.pid, boot: bootId() });
    };
    await h.round({ launch: live });
    const runId = readClaim(h.paths, key)!.runId;
    assert.equal(readClaim(h.paths, key)!.state, "started");
    return { h, runId };
  }

  it("still launches the run again after a power cut before the worker's first state", async () => {
    const { h, runId } = await launchedLive();
    // The worker died with the machine before its first state. The machine started again.
    updateRecord(h.paths, runId, { pid: 999_999, boot: "an-earlier-boot" });
    h.wait(3_600_000);
    await h.round();
    await h.round();
    assert.deepEqual(h.launched.filter((line) => line.startsWith("start ")), [`start ${runId}`, `start ${runId}`]);
  });

  it("tells the person when the worker refuses the run after the round that launched it", async () => {
    const { h, runId } = await launchedLive();
    // As checkedText does: the record keeps why, and endWorker clears the pid.
    updateRecord(h.paths, runId, { refused: "the file changed after sous checked it, so the run did not start", pid: undefined, boot: undefined });
    h.wait(3_600_000);
    await h.round();
    assert.ok(h.told.some((line) => line.includes("did not start") && line.includes(`sous rerun ${runId}`)), JSON.stringify(h.told));
    assert.equal(h.launched.filter((line) => line.startsWith("start ")).length, 1, "a refused run is not launched again");
  });
});

describe("a trigger run the person replaced by hand while its worker loaded", () => {
  /** A launcher that writes a live worker's pid, as the real one does before it returns. */
  const live = (h: TriggerHome): Launcher => (paths, runId, mode) => {
    h.launched.push(`${mode} ${runId}`);
    updateRecord(paths, runId, { pid: process.pid, boot: bootId() });
  };
  const byHand = (h: TriggerHome) => startRun(h.paths, h.launch, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: readClaim(h.paths, key)!.event } }).runId;

  it("never launches again after its worker died with the machine", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round({ launch: live(h) });
    const first = readClaim(h.paths, key)!.runId;
    assert.equal(readClaim(h.paths, key)!.state, "started");
    const mine = byHand(h);
    assert.deepEqual(readClaim(h.paths, key)!.again.map((entry) => entry.runId), [mine]);
    // A power cut: the first worker died with an earlier boot, before its first state.
    updateRecord(h.paths, first, { pid: 999_999, boot: "an-earlier-boot" });
    h.wait(3_600_000);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${first}`, `start ${mine}`]);
    assert.equal(readClaim(h.paths, key)!.state, "started");
  });

  it("never launches again when the round was cut after the launch and the worker then ended", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ launch: live(h), cut: (at) => { if (at === "launched") throw new Error("cut"); } }));
    const first = readClaim(h.paths, key)!.runId;
    assert.equal(readClaim(h.paths, key)!.state, "claimed");
    const mine = byHand(h);
    // The first worker ends in this boot before its first state.
    updateRecord(h.paths, first, { pid: 999_999, boot: bootId() });
    h.wait(3_600_000);
    await h.round();
    await h.round();
    assert.deepEqual(starts(h), [`start ${first}`, `start ${mine}`]);
    assert.equal(readClaim(h.paths, key)!.state, "started", "the replaced run's claim stays started");
  });
});

describe("a claim whose round was cut after its record and before its launch", () => {
  it("waits for the person's approval of an edited nested workflow, then checks the item with get", async () => {
    // fix calls the saved workflow helper by name, so its yes covers helper's text too.
    const h = triggerHome({ meta: {} });
    const helper = join(h.projectDir, ".sous", "workflows", "helper.js");
    writeFileSync(helper, `export const meta = { name: "helper", description: "the helper" }\nreturn 'helped'\n`);
    const file = join(h.projectDir, ".sous", "workflows", "fix.js");
    writeFileSync(file, readFileSync(file, "utf8").replace("return 'ok'", 'return await workflow("helper", {})'));
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "record") throw new Error("cut"); } }));
    const claim = readClaim(h.paths, key)!;
    assert.ok(loadRecord(h.paths, claim.runId), "the record was written");
    assert.equal(claim.launchingAt, undefined, "the launch never began");
    // Days later the item closed, and helper changed with no yes.
    h.wait(3 * 86_400_000);
    h.w.touch(1, { open: false });
    writeFileSync(helper, readFileSync(helper, "utf8").replace("'helped'", "'edited'"));
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(readClaim(h.paths, key)!.held, "not approved");
    // The person approves helper. The next round asks the source, and the closed item is skipped.
    approveWorkflow(h.paths, helper, readFileSync(helper, "utf8"), PERSON);
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(readClaim(h.paths, key)!.state, "skipped");
  });
});
