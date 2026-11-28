import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { approveWorkflow } from "../../../src/runs/approvals.js";
import { createRun } from "../../../src/runs/launch.js";
import { discardRun, listRuns, pruneRuns, rerunRun, resumeRun, startRun, stopRun } from "../../../src/runs/run.js";
import { removeRun } from "../../../src/runs/remove.js";
import { loadRecord, updateRecord } from "../../../src/runs/records.js";
import type { Launcher } from "../../../src/runs/launch.js";
import { listClaims, readClaim } from "../../../src/runs/triggers/items.js";
import { readTriggers, releaseTrigger, turnOff, writeTriggers } from "../../../src/runs/triggers/registry.js";
import { round, type CutPoint } from "../../../src/runs/triggers/round.js";
import { tick } from "../../../src/runs/service.js";
import { claimFileOf, keyHash, markers, readCursor, readTriggerLog, takeTriggerLock, releaseTriggerLock } from "../../../src/runs/triggers/store.js";
import { PERSON, fakeRunner, inProcess, plantState } from "../../../src/testing.js";
import { triggerHome, workflowText, type TriggerHome } from "../../helpers/triggers.js";

// A round polls each trigger that is due, claims what its events start, and settles each claim
// that waits. These tests drive rounds by hand against the fake source in
// test/fixtures/sources/world.mjs. The launcher only notes the runs it would start.

const key = (id: number) => `world/item/${id}`;
const started = (h: TriggerHome) => h.launched.filter((line) => line.startsWith("start ")).map((line) => line.slice(6));
const runOf = (h: TriggerHome, id: number) => readClaim(h.paths, key(id))?.runId;
const done = (h: TriggerHome, runId: string) => {
  const at = new Date().toISOString();
  plantState(h.paths, { runId, status: "completed", startedAt: at, updatedAt: at, completedAt: at, agents: [], logs: [], phases: [] });
};

describe("a trigger from that moment", () => {
  it("starts nothing for what matched before turn-on, and one run for an item that starts to match after", async () => {
    const h = triggerHome({ world: { loudFirst: true } });
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: false });
    const { triggers } = await h.on();
    const trigger = triggers[0]!;
    assert.equal((await h.round()).claimed.length, 0, "the first poll's events start nothing");
    assert.deepEqual(h.launched, []);

    h.w.touch(2, { open: true });
    const report = await h.round();
    assert.deepEqual(report.claimed, [key(2)], "an old item that starts to match after turn-on starts a run");
    const runId = runOf(h, 2)!;
    assert.deepEqual(started(h), [runId]);
    const record = loadRecord(h.paths, runId)!;
    assert.equal(record.origin, "event");
    assert.deepEqual(record.through, { kind: "trigger", trigger: trigger.id });
    assert.deepEqual(record.event, { key: key(2), url: "https://world.test/items/2", trigger: trigger.id });
    assert.equal((record.args.event as { key: string }).key, key(2), "the run gets the event as its input");
    assert.equal(readClaim(h.paths, key(2))?.state, "started");
    assert.deepEqual(markers(h.paths), [], "a started claim keeps no marker");

    h.w.touch(2, { title: "edited" });
    h.w.touch(1, { title: "edited too" });
    await h.round();
    assert.deepEqual(started(h), [runId], "a later change of a claimed item starts nothing, nor does an item that matched at turn-on");
    assert.ok(readTriggerLog(h.paths).some((line) => line.decision === "follow-up" && line.key === key(2) && line.runId === runId));
  });

  it("starts twenty items in one round when the trigger has no limits", async () => {
    const h = triggerHome({ world: { pageSize: 7 } });
    await h.on();
    for (let id = 1; id <= 20; id++) h.w.touch(id, { open: true });
    const report = await h.round();
    assert.equal(report.claimed.length, 20);
    assert.equal(new Set(started(h)).size, 20);
    assert.equal(listRuns(h.paths).length, 20);
  });

  it("ignores a kind the trigger does not start on, and an author that does not pass from", async () => {
    const h = triggerHome({ on: { from: "me" } });
    await h.on();
    h.w.touch(1, { open: true, author: "stranger", trust: "unknown" });
    h.w.touch(2, { open: true, author: "me", trust: "self" });
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 2)]);
    assert.equal(readClaim(h.paths, key(1)), undefined, "an item the trigger ignores gets no claim");
    assert.match(readTriggerLog(h.paths).find((line) => line.decision === "ignored" && line.key === key(1))?.why ?? "", /stranger \(unknown\) does not pass from/);
  });
});

describe("one run per item", () => {
  it("gives an item two triggers match one run, by the trigger whose poll sees it first", async () => {
    const h = triggerHome();
    h.workflow("review", { source: "world", watch: h.w.watch({ labels: [] }) });
    await h.on();
    const { notes } = await h.on({ workflow: "review" });
    assert.match(notes.join("\n"), /uses the source world too/);
    h.w.touch(1, { open: true });
    await h.round();
    await h.round();
    assert.equal(started(h).length, 1);
    assert.equal(listRuns(h.paths).length, 1);
    const claim = readClaim(h.paths, key(1))!;
    const other = readTriggers(h.paths).find((trigger) => claim.by.kind === "trigger" && trigger.id !== claim.by.trigger)!;
    const seen = readTriggerLog(h.paths).find((line) => line.trigger === other.id && line.key === key(1));
    assert.match(seen?.why ?? "", new RegExp(`claimed the item first, for run ${claim.runId}`), "the second trigger logs why it starts nothing");
  });

  it("keeps the claim when the run fails, so the item does not start again", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    const runId = runOf(h, 1)!;
    const at = new Date().toISOString();
    plantState(h.paths, { runId, status: "failed", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [] });
    h.w.touch(1, { open: false });
    h.w.touch(1, { open: true });
    await h.round();
    assert.deepEqual(started(h), [runId]);
  });

  it("does not start an item again after the trigger is turned off and on", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    await h.on();
    h.w.touch(1, { open: false });
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1), runOf(h, 2)]);
  });

  it("lets a person's start by hand take an item whose claim waits, and then starts nothing more", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    const waiting = readClaim(h.paths, key(2))!;
    assert.match(waiting.held ?? "", /maxActive: 1 of 1/);
    const mine = createRun(h.paths, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event: waiting.event } });
    const claim = readClaim(h.paths, key(2))!;
    assert.equal(claim.state, "skipped");
    assert.equal(claim.why, `the person started run ${mine.runId} by hand`);
    assert.deepEqual(claim.again.map((entry) => entry.runId), [mine.runId]);
    done(h, runOf(h, 1)!);
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1)], "the trigger never starts the claim the person took");
    assert.deepEqual(markers(h.paths), []);
  });

  it("does nothing while another process holds the lock", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const token = takeTriggerLock(h.paths)!;
    assert.equal((await h.round()).ran, false);
    assert.deepEqual(h.w.calls().filter((call) => call === "poll").length, 1, "only the turn-on polled");
    releaseTriggerLock(h.paths, token);
    assert.equal((await h.round()).ran, true);
    assert.equal(started(h).length, 1);
  });
});

describe("a power cut at any point", () => {
  const points: CutPoint[] = ["poll", "answer", "marker", "claim", "cursor", "createRun", "record", "launch"];
  for (const point of points) {
    it(`at ${point}: the next round starts the item once`, async () => {
      const h = triggerHome();
      await h.on();
      h.w.touch(1, { open: true });
      let cut = false;
      await assert.rejects(
        h.round({
          cut: (at) => {
            if (at === point && !cut) {
              cut = true;
              throw new Error(`power cut at ${point}`);
            }
          },
        }),
        new RegExp(`power cut at ${point}`),
      );
      assert.equal(cut, true);
      await h.round();
      await h.round();
      const claim = readClaim(h.paths, key(1))!;
      assert.equal(claim.state, "started");
      assert.deepEqual(started(h), [claim.runId], "one launch, of the claim's run");
      assert.deepEqual(listRuns(h.paths).map((run) => run.runId), [claim.runId], "one record");
      assert.deepEqual(markers(h.paths), []);
    });
  }

  it("at launched, after the worker started and before the claim says so: the next round marks it started and launches nothing", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "launched") throw new Error("cut"); } }));
    const runId = runOf(h, 1)!;
    assert.equal(readClaim(h.paths, key(1))!.state, "claimed");
    // The worker the launch started saved its first state.
    const at = new Date().toISOString();
    plantState(h.paths, { runId, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [] });
    await h.round();
    assert.equal(readClaim(h.paths, key(1))!.state, "started");
    assert.deepEqual(started(h), [runId], "one launch");
    assert.deepEqual(markers(h.paths), []);
  });

  it("writes the claim's run while it holds the claim's lock, so a start by hand never lands in between", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const held: Record<string, boolean> = {};
    await h.round({ cut: (at) => { if (at === "createRun" || at === "record") held[at] = existsSync(`${claimFileOf(h.paths, keyHash(key(1)))}.lock`); } });
    assert.deepEqual(held, { createRun: true, record: true });
    assert.equal(existsSync(`${claimFileOf(h.paths, keyHash(key(1)))}.lock`), false, "and gives it back");
  });

  it("leaves no claim a later round misses when the cut comes between the claim and the cursor", async () => {
    const h = triggerHome({ on: { burst: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "cursor") throw new Error("cut"); } }));
    // The poll again sees the claim the cut left, and it still counts toward the burst.
    h.w.touch(2, { open: true });
    await h.round();
    assert.match(readTriggers(h.paths)[0]!.held ?? "", /^burst: 2 new items/);
  });
});

describe("a round cut off after its claims", () => {
  it("keeps the claims waiting while the next poll fails, and the poll that answers checks them against burst", async () => {
    const h = triggerHome({ on: { burst: 2 } });
    const id = (await h.on()).triggers[0]!.id;
    for (const item of [1, 2, 3, 4]) h.w.touch(item, { open: true });
    let claims = 0;
    await assert.rejects(h.round({ cut: (at) => { if (at === "claim" && ++claims === 4) throw new Error("cut"); } }));
    assert.equal(listClaims(h.paths).length, 3, "the cut came before the fourth claim");
    assert.equal(readTriggers(h.paths)[0]!.held, undefined, "the cut came before the burst check");
    h.w.set((state) => {
      state.fail = "the network is not up yet";
    });
    assert.deepEqual((await h.round()).failed, [id]);
    assert.deepEqual(h.launched, [], "no claim of the cut-off round starts before its burst check");
    assert.ok(readCursor(h.paths, id)!.claiming, "the failed poll keeps the mark");
    h.w.set((state) => {
      delete state.fail;
    });
    await h.round();
    assert.match(readTriggers(h.paths)[0]!.held ?? "", /^burst: 4 new items/);
    assert.deepEqual(h.launched, []);
    assert.equal(readCursor(h.paths, id)!.claiming, undefined);
  });

  it("keeps the mark when the person turns the trigger on again", async () => {
    const h = triggerHome({ on: { burst: 2 } });
    const id = (await h.on()).triggers[0]!.id;
    for (const item of [1, 2, 3, 4]) h.w.touch(item, { open: true });
    let claims = 0;
    await assert.rejects(h.round({ cut: (at) => { if (at === "claim" && ++claims === 4) throw new Error("cut"); } }));
    const claiming = readCursor(h.paths, id)!.claiming;
    await h.on();
    assert.equal(readCursor(h.paths, id)!.claiming, claiming);
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.match(readTriggers(h.paths)[0]!.held ?? "", /^burst: 3 new items/);
  });

  it("asks the source about a claim the cut left once it waited past a poll interval, and skips it when the item closed", async () => {
    const h = triggerHome({ on: { burst: 5 } });
    const id = (await h.on()).triggers[0]!.id;
    for (const item of [1, 2]) h.w.touch(item, { open: true });
    let claims = 0;
    await assert.rejects(h.round({ cut: (at) => { if (at === "claim" && ++claims === 2) throw new Error("cut"); } }));
    assert.equal(listClaims(h.paths).length, 1);
    h.w.set((state) => {
      state.fail = "the network is down";
    });
    await h.round();
    h.w.touch(1, { open: false });
    h.w.set((state) => {
      delete state.fail;
    });
    await h.round();
    assert.equal(readCursor(h.paths, id)!.claiming, undefined);
    assert.equal(readClaim(h.paths, key(1))!.state, "skipped", "the item closed while its claim waited");
    assert.deepEqual(started(h), [runOf(h, 2)]);
  });

  it("lets sous stop stop a run its claim has not launched, so no later round launches it", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "record") throw new Error("cut"); } }));
    const first = runOf(h, 1)!;
    assert.deepEqual(stopRun(h.paths, first, PERSON), { outcome: "stopped" });
    const claim = readClaim(h.paths, key(1))!;
    assert.deepEqual([claim.state, claim.why], ["skipped", `sous stop stopped run ${first} before it started`]);
    for (let n = 0; n < 3; n++) await h.round();
    assert.deepEqual(h.launched, [], "no round launched the stopped run");
    assert.deepEqual(markers(h.paths), []);
    assert.deepEqual(stopRun(h.paths, first, PERSON), { outcome: "never-started" }, "a second stop changes nothing");
  });

  it("lets the person's start take an item whose run has a record but never launched, so no round launches that run too", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "record") throw new Error("cut"); } }));
    const first = runOf(h, 1)!;
    assert.ok(loadRecord(h.paths, first), "the cut left the run's record");
    const event = readClaim(h.paths, key(1))!.event!;
    const mine = startRun(h.paths, h.launch, { who: PERSON, workflow: "fix", projectDir: h.projectDir, inputs: { event } }).runId;
    const claim = readClaim(h.paths, key(1))!;
    assert.deepEqual([claim.state, claim.why], ["skipped", `the person started run ${mine} by hand`]);
    for (let n = 0; n < 3; n++) await h.round();
    assert.deepEqual(started(h), [mine], "only the person's run works on the item");
  });

  it("lets the person remove a run its claim has not launched, and no round makes it again", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "record") throw new Error("cut"); } }));
    const first = runOf(h, 1)!;
    removeRun(h.paths, first, PERSON);
    assert.equal(loadRecord(h.paths, first), undefined);
    const claim = readClaim(h.paths, key(1))!;
    assert.deepEqual([claim.state, claim.why], ["skipped", `the person removed run ${first} before it started`]);
    for (let n = 0; n < 3; n++) await h.round();
    assert.deepEqual(h.launched, [], "the removed run never came back");
  });

  it("never resumes a run the person reran since, by the service or by sous resume", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    const first = runOf(h, 1)!;
    const at = new Date().toISOString();
    plantState(h.paths, { runId: first, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, first)!.file, "utf8") });
    const again = rerunRun(h.paths, h.launch, first, { place: "none", who: PERSON }).runId;
    tick(h.paths, h.launch, { now: new Date(), log: () => {}, notify: h.tell });
    assert.deepEqual(h.launched, [`start ${first}`, `start ${again}`], "the service did not resume the cut-off run");
    assert.throws(() => resumeRun(h.paths, h.launch, first, PERSON), (error: Error & { code?: string }) => error.code === "item_taken" && error.message.includes(`run ${again} started on it since`));
    assert.deepEqual(h.launched, [`start ${first}`, `start ${again}`]);
  });

  it("asks the source before it launches a run whose record a cut left, and a run that never starts holds no place under maxActive", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "record") throw new Error("cut"); } }));
    const first = runOf(h, 1)!;
    assert.ok(loadRecord(h.paths, first), "the cut came after the record");
    h.w.touch(1, { open: false });
    h.w.touch(2, { open: true });
    await h.round();
    assert.equal(readClaim(h.paths, key(1))!.state, "skipped");
    assert.equal(h.launched.filter((line) => line.endsWith(first)).length, 0, "the closed item's run never launched");
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 2)], "the run that never started does not hold maxActive");
  });

  it("tells the person once of a run its worker refused, or whose worker never wrote a thing, and frees its place under maxActive", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    const quiet: Launcher = (_paths, runId, mode) => void h.launched.push(`${mode} ${runId}`);
    h.w.touch(1, { open: true });
    await h.round({ launch: quiet });
    const first = runOf(h, 1)!;
    assert.equal(markers(h.paths).length, 1, "the launched run shows no worker yet");
    updateRecord(h.paths, first, { refused: "fix.js changed after sous checked it, so the run did not start" });
    h.w.touch(2, { open: true });
    await h.round({ launch: quiet });
    assert.deepEqual(started(h), [first, runOf(h, 2)], "the refused run holds no place");
    assert.deepEqual(h.told.filter((line) => line.startsWith("fix did not start")), [`fix did not start: ${readClaim(h.paths, key(1))!.url}: fix.js changed after sous checked it, so the run did not start. The item stays with this run. sous rerun ${first} starts it again.`]);
    h.w.touch(3, { open: true });
    await h.round({ launch: quiet });
    assert.deepEqual(started(h), [first, runOf(h, 2), runOf(h, 3)], "a run with no state 10 minutes after its launch holds none either");
    assert.match(h.told.filter((line) => line.startsWith("fix did not start"))[1] ?? "", new RegExp(`run ${runOf(h, 2)} launched, and its worker ended before it wrote a thing`));
    assert.equal(readClaim(h.paths, key(1))!.state, "started", "a run that did not start keeps its item");
    await h.round();
    assert.equal(h.told.filter((line) => line.startsWith("fix did not start")).length, 3, "once each");
    assert.deepEqual(markers(h.paths), []);
  });

  it("does not count again a claim that waits under maxActive, so no burst comes of it", async () => {
    const h = triggerHome({ on: { burst: 1, maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    h.w.touch(2, { open: true });
    await h.round();
    for (let n = 0; n < 3; n++) {
      h.w.touch(2, { title: `edit ${n}` });
      await h.round();
    }
    assert.equal(readTriggers(h.paths)[0]!.held, undefined);
    assert.equal(started(h).length, 1);
  });

  it("marks a claim started, and launches nothing, when its run launched and was removed before the claim said so", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: (at) => { if (at === "launched") throw new Error("cut"); } }));
    const runId = runOf(h, 1)!;
    done(h, runId);
    assert.deepEqual(discardRun(h.paths, runId, PERSON, { remove: true }), []);
    removeRun(h.paths, runId, PERSON);
    assert.equal(loadRecord(h.paths, runId), undefined);
    await h.round();
    await h.round();
    const claim = readClaim(h.paths, key(1))!;
    assert.equal(claim.state, "started");
    assert.deepEqual(started(h), [runId], "one launch");
    assert.deepEqual(markers(h.paths), []);
  });
});

describe("a claim waits on its trigger until its run launches", () => {
  const cutAt = (point: CutPoint) => (at: CutPoint) => {
    if (at === point) throw new Error("cut");
  };

  it("is skipped when the person turns the trigger on with another on entry, so the old terms start nothing", async () => {
    const h = triggerHome({ on: { from: "anyone" } });
    await h.on({ yes: true });
    h.w.touch(1, { open: true, author: "stranger", trust: "outside" });
    await assert.rejects(h.round({ cut: cutAt("createRun") }));
    h.workflow("fix", { source: "world", watch: h.w.watch(), from: "me" });
    await h.round();
    assert.match(readTriggers(h.paths)[0]!.stopped ?? "", /on entry .* changed/);
    await h.on();
    await h.round();
    assert.deepEqual(h.launched, []);
    const claim = readClaim(h.paths, key(1))!;
    assert.equal(claim.state, "skipped");
    assert.equal(claim.why, "the trigger was turned on with another on entry since the item matched");
  });

  it("starts after the person turns the same entry on again, once get says the item still matches", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: cutAt("createRun") }));
    const source = readTriggers(h.paths)[0]!.source.file;
    writeFileSync(source, `${readFileSync(source, "utf8")}\n// changed\n`);
    await h.round();
    assert.match(readClaim(h.paths, key(1))!.held ?? "", /^the trigger stopped/);
    await h.on();
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1)]);
    assert.ok(h.w.calls().includes("get"));
  });

  it("is skipped, and its run never launches, when the person turns the trigger off after its record was written", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: cutAt("record") }));
    assert.ok(loadRecord(h.paths, runOf(h, 1)!), "the record is on the disk");
    const result = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    assert.deepEqual(result.skipped, [key(1)]);
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(readClaim(h.paths, key(1))!.state, "skipped");
  });

  it("holds, and its run never launches, while the trigger is stopped or held", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: cutAt("record") }));
    h.workflow("fix", { source: "world", watch: h.w.watch({ labels: ["bug"] }) });
    await h.round();
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.match(readClaim(h.paths, key(1))!.held ?? "", /^the trigger stopped/);

    const g = triggerHome({ on: { burst: 5 } });
    await g.on();
    g.w.touch(1, { open: true });
    await assert.rejects(g.round({ cut: cutAt("record") }));
    const triggers = readTriggers(g.paths);
    writeTriggers(g.paths, [{ ...triggers[0]!, held: "gap: lost events", heldAt: new Date().toISOString() }]);
    await g.round();
    assert.deepEqual(g.launched, []);
    assert.equal(readClaim(g.paths, key(1))!.held, "gap: lost events");
  });

  it("asks the source nothing while its workflow waits for the person's approval", async () => {
    const h = triggerHome();
    await h.on();
    const file = readTriggers(h.paths)[0]!.file;
    writeFileSync(file, readFileSync(file, "utf8").replace("return 'ok'", "return 'edited'"));
    for (const id of [1, 2, 3]) h.w.touch(id, { open: true });
    for (let n = 0; n < 6; n++) await h.round();
    assert.equal(h.w.calls().filter((call) => call === "get").length, 0);
    approveWorkflow(h.paths, file, readFileSync(file, "utf8"), PERSON);
    await h.round();
    assert.equal(started(h).length, 3);
    assert.equal(h.w.calls().filter((call) => call === "get").length, 3, "one get for each claim that waited");
  });

  it("asks the source once a poll interval about a claim that could not start", async () => {
    const h = triggerHome({ on: { every: "1h" } });
    await h.on();
    const file = readTriggers(h.paths)[0]!.file;
    writeFileSync(file, readFileSync(file, "utf8").replace('"place":"none"', '"place":"folder"'));
    approveWorkflow(h.paths, file, readFileSync(file, "utf8"), PERSON);
    h.w.touch(1, { open: true });
    h.wait(3600_000);
    await h.round();
    assert.match(readClaim(h.paths, key(1))!.held ?? "", /^the run could not start/);
    // The poll that claimed the item counts as a check, so the first get comes an hour after it.
    for (let n = 0; n < 5; n++) await h.round();
    assert.equal(h.w.calls().filter((call) => call === "get").length, 0, "the poll saw the item match under an hour ago");
    for (let n = 0; n < 6; n++) await h.round();
    assert.equal(h.w.calls().filter((call) => call === "get").length, 1, "rounds 10 minutes apart under an hour's poll interval");
  });

  it("skips a waiting claim whose item is gone, from a get that gives no event", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    done(h, runOf(h, 1)!);
    h.w.touch(2, { gone: true });
    await h.round();
    const claim = readClaim(h.paths, key(2))!;
    assert.deepEqual([claim.state, claim.why], ["skipped", "it is gone"]);
    assert.deepEqual(started(h), [runOf(h, 1)]);
  });

  it("waits longer after each failed get, while the polls answer, and goes on once a get answers", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    done(h, runOf(h, 1)!);
    h.w.set((state) => {
      state.failGet = "the item API is down";
    });
    // Rounds a second apart, an hour on, so the claim needs a get on each.
    const base = h.now().getTime() + 3600_000;
    for (let s = 0; s <= 20; s++) await h.round({ now: new Date(base + s * 1000) });
    const gets = () => h.w.calls().filter((call) => call === "get").length;
    assert.equal(gets(), 3, "gets at 0, 5 and 15 seconds, each wait twice the last");
    const claim = readClaim(h.paths, key(2))!;
    assert.equal(claim.getFailures, 3);
    assert.match(claim.held ?? "", /^the source's get failed: .*the item API is down/);
    h.w.set((state) => {
      delete state.failGet;
    });
    await h.round({ now: new Date(base + 34_000) });
    assert.equal(gets(), 3, "the next get waits 20 seconds");
    await h.round({ now: new Date(base + 35_000) });
    assert.equal(gets(), 4);
    assert.equal(started(h).length, 2);
    const after = readClaim(h.paths, key(2))!;
    assert.deepEqual([after.getFailures, after.getRetryAt], [undefined, undefined]);
  });

  it("asks the source nothing while its polls fail, and goes on once one answers", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    done(h, runOf(h, 1)!);
    h.w.set((state) => {
      state.fail = "the network is down";
    });
    await h.round();
    assert.equal(h.w.calls().filter((call) => call === "get").length, 0);
    assert.deepEqual(started(h), [runOf(h, 1)]);
    h.w.set((state) => {
      delete state.fail;
    });
    h.wait(3600_000);
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1), runOf(h, 2)]);
  });

  it("keeps its run's record through sous prune, so the claim still launches that run", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    await assert.rejects(h.round({ cut: cutAt("record") }));
    const runId = runOf(h, 1)!;
    assert.deepEqual(pruneRuns(h.paths, 0, PERSON, new Date(Date.now() + 86_400_000)), []);
    assert.ok(loadRecord(h.paths, runId));
    await h.round();
    assert.deepEqual(started(h), [runId]);
  });

  it("counts a flood longer than one round's pages toward one burst", async () => {
    const h = triggerHome({ on: { burst: 10 }, world: { pageSize: 1 } });
    await h.on();
    for (let id = 1; id <= 12; id++) h.w.touch(id, { open: true });
    await h.round();
    assert.equal(listClaims(h.paths).length, 10, "a round reads 10 pages");
    assert.deepEqual(h.launched, [], "the claims wait until the source has no more");
    await h.round();
    assert.match(readTriggers(h.paths)[0]!.held ?? "", /^burst: 11 new items/);
    assert.deepEqual(h.launched, []);
  });
});

describe("a real kill", () => {
  it("leaves the first claim whole on the disk, and the next round starts each item once", async () => {
    const h = triggerHome();
    const trigger = (await h.on()).triggers[0]!.id;
    for (const id of [1, 2, 3]) h.w.touch(id, { open: true });
    const before = readCursor(h.paths, trigger);
    const launches = join(h.paths.home, "child-launches.txt");
    const fixture = join(import.meta.dirname, "..", "..", "fixtures", "triggers", "rounder.ts");
    const clock = h.now().getTime() + 10 * 60_000;
    const child = spawn(process.execPath, ["--import", "tsx", fixture, h.paths.home, launches, String(clock)], { stdio: ["ignore", "pipe", "inherit"] });
    const exited = once(child, "exit");
    let out = "";
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk) => {
        out += chunk;
        if (out.includes("\n")) resolve();
      });
      void exited.then(() => reject(new Error(`the round ended before its second claim: ${out}`)));
    });
    child.kill("SIGKILL");
    const [, signal] = await exited;
    assert.equal(signal, "SIGKILL");

    // The cursor's claiming mark went to the disk, then the marker, then the claim: each file
    // before its name, and each name before the next step.
    assert.equal(out, "CLAIMED fsync,rename,fsync,fsync,rename,fsync,fsync,link,fsync\n");
    const claims = listClaims(h.paths);
    assert.equal(claims.length, 1, "the kill came after one claim");
    assert.equal(claims[0]!.state, "claimed");
    const { claiming, ...cursor } = readCursor(h.paths, trigger)!;
    assert.deepEqual(cursor, before, "the cursor did not move");
    assert.equal(claiming, new Date(clock).toISOString(), "the claims of the killed round wait for a burst check");
    assert.equal(existsSync(launches), false, "the killed round launched nothing");

    await h.round();
    await h.round();
    const after = listClaims(h.paths);
    assert.deepEqual(after.map((claim) => claim.key).sort(), [key(1), key(2), key(3)]);
    assert.equal(after.find((claim) => claim.key === claims[0]!.key)!.runId, claims[0]!.runId, "the claim kept the run id it had before the kill");
    assert.ok(after.every((claim) => claim.state === "started"));
    assert.deepEqual(started(h).sort(), after.map((claim) => claim.runId).sort(), "one start per claim, of its run");
    assert.deepEqual(listRuns(h.paths).map((run) => run.runId).sort(), after.map((claim) => claim.runId).sort(), "one record per claim");
    assert.deepEqual(markers(h.paths), []);
  });
});

describe("holds", () => {
  it("holds every new item of a burst, tells once, and after the release checks each with get", async () => {
    const h = triggerHome({ on: { burst: 2 } });
    await h.on();
    for (const id of [1, 2, 3]) h.w.touch(id, { open: true });
    await h.round();
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(h.told.filter((line) => line.startsWith("fix holds its new items")).length, 1);
    assert.match(readTriggers(h.paths)[0]!.held ?? "", /^burst: 3 new items in one poll, more than burst 2/);
    for (const id of [1, 2, 3]) assert.match(readClaim(h.paths, key(id))!.held ?? "", /^burst/);

    h.w.touch(3, { open: false });
    await assert.rejects(releaseTrigger(h.paths, { workflow: "fix", projectDir: h.projectDir, who: { by: "agent", through: { kind: "agent", program: "claude" } } }), { code: "trigger_for_people" });
    assert.equal(readTriggers(h.paths)[0]!.held !== undefined, true);
    assert.equal((await releaseTrigger(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON })).length, 1);
    await h.round();
    assert.deepEqual(new Set(started(h)), new Set([runOf(h, 1), runOf(h, 2)]));
    const skipped = readClaim(h.paths, key(3))!;
    assert.equal(skipped.state, "skipped");
    assert.equal(skipped.why, "closed");
    assert.ok(h.told.some((line) => line.startsWith("An item that waited was skipped") && line.includes("items/3: closed")));
    assert.ok(h.w.calls().filter((call) => call === "get").length >= 3, "each held claim was checked with get");
  });

  it("holds on a gap the source reports", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    h.w.set((state) => {
      state.gap = "events before 10:00 are lost";
    });
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(readTriggers(h.paths)[0]!.held, "gap: events before 10:00 are lost");
  });

  it("starts one run at a time under maxActive, and the next once the first finishes", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1)]);
    done(h, runOf(h, 1)!);
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1), runOf(h, 2)]);
    assert.ok(h.w.calls().includes("get"), "the claim that waited was checked again");
  });

  it("starts no more than perDay runs in 24 hours", async () => {
    const h = triggerHome({ on: { perDay: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    done(h, runOf(h, 1)!);
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1)]);
    assert.match(readClaim(h.paths, key(2))!.held ?? "", /^perDay: 1 of 1/);
  });

  it("holds the claims of an edited workflow until the person approves it, and tells once", async () => {
    const h = triggerHome();
    await h.on();
    const file = readTriggers(h.paths)[0]!.file;
    writeFileSync(file, readFileSync(file, "utf8").replace("return 'ok'", "return 'edited'"));
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.equal(readClaim(h.paths, key(1))!.held, "not approved");
    assert.equal(h.told.filter((line) => line.startsWith("fix needs your approval")).length, 1);
    approveWorkflow(h.paths, file, readFileSync(file, "utf8"), PERSON);
    await h.round();
    assert.equal(started(h).length, 2);
  });

  it("checks a claim that waited for approval with get, also when the person approves while the round runs", async () => {
    const h = triggerHome();
    await h.on();
    const file = readTriggers(h.paths)[0]!.file;
    writeFileSync(file, readFileSync(file, "utf8").replace("return 'ok'", "return 'edited'"));
    h.w.touch(1, { open: true });
    await h.round();
    assert.equal(readClaim(h.paths, key(1))!.held, "not approved");
    // Three days on the item has closed. The person approves the edit in another process after the
    // round read the workflow as unapproved and before it makes the run, here at the createRun cut.
    h.wait(3 * 86_400_000);
    h.w.touch(1, { open: false });
    await h.round({ cut: (at) => { if (at === "createRun") approveWorkflow(h.paths, file, readFileSync(file, "utf8"), PERSON); } });
    assert.deepEqual(h.launched, [], "the round launched the run with no get");
    await h.round();
    assert.deepEqual(h.launched, [], "a run started for an item that closed while its claim waited");
    assert.ok(h.w.calls().includes("get"), `no get checked the claim that waited three days: ${JSON.stringify(h.w.calls())}`);
    assert.equal(readClaim(h.paths, key(1))!.state, "skipped");
  });
});

describe("a trigger stops", () => {
  it("when its on entry changes, and tells once", async () => {
    const h = triggerHome();
    await h.on();
    h.workflow("fix", { source: "world", watch: h.w.watch({ labels: ["bug"] }) });
    h.w.touch(1, { open: true, labels: ["bug"] });
    await h.round();
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.match(readTriggers(h.paths)[0]!.stopped ?? "", /the on entry of .* changed/);
    assert.equal(h.told.filter((line) => line.startsWith("fix stopped watching")).length, 1);
  });

  it("when its source file changes", async () => {
    const h = triggerHome();
    await h.on();
    const source = readTriggers(h.paths)[0]!.source.file;
    writeFileSync(source, `${readFileSync(source, "utf8")}\n// changed\n`);
    h.w.touch(1, { open: true });
    await h.round();
    assert.deepEqual(h.launched, []);
    assert.match(readTriggers(h.paths)[0]!.stopped ?? "", /source file .* changed/);
  });

  it("and its waiting claims hold, then the turn-off skips them", async () => {
    const h = triggerHome({ on: { maxActive: 1 } });
    await h.on();
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    const result = await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    assert.deepEqual(result.skipped, [key(2)]);
    assert.equal(readClaim(h.paths, key(2))!.why, `the trigger ${result.off[0]} was turned off`);
    assert.equal(readCursor(h.paths, result.off[0]!), undefined);
    await h.round();
    assert.deepEqual(started(h), [runOf(h, 1)]);
  });
});

describe("a poll that fails", () => {
  it("keeps the cursor, waits longer each time, and goes on when the source answers", async () => {
    const h = triggerHome();
    const id = (await h.on()).triggers[0]!.id;
    const before = readCursor(h.paths, id)!.cursor;
    h.w.touch(1, { open: true });
    h.w.set((state) => {
      state.fail = "the server said 502";
    });
    const report = await h.round();
    assert.deepEqual(report.failed, [id]);
    const cursor = readCursor(h.paths, id)!;
    assert.deepEqual(cursor.cursor, before);
    assert.equal(cursor.failures, 1);
    assert.match(cursor.error ?? "", /502/);
    h.w.set((state) => {
      delete state.fail;
    });
    await h.round();
    assert.equal(readCursor(h.paths, id)!.failures, 0);
    assert.equal(started(h).length, 1);
  });

  it("claims nothing of a poll with one bad event", async () => {
    const h = triggerHome({ world: { badEvent: true } });
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    assert.deepEqual(listClaims(h.paths), []);
    h.w.set((state) => {
      delete state.badEvent;
    });
    await h.round();
    assert.equal(started(h).length, 1);
  });

  it("writes a bad event's text to the cursor, the trigger log and the service log on one line with no hidden character", async () => {
    const hidden = new RegExp(`[${String.fromCharCode(0x2028, 0x2029, 0x202e)}${String.fromCharCode(0x80)}-${String.fromCharCode(0x9f)}]`);
    const h = triggerHome({ world: { badEvent: true } });
    const copy = join(h.projectDir, ".sous", "sources", "world.mjs");
    writeFileSync(copy, readFileSync(copy, "utf8").replace('id: "bad id with spaces"', 'id: "a\\u2028trigger fix: started run x\\u202eabc\\u009b31m"'));
    const id = (await h.on()).triggers[0]!.id;
    h.w.touch(1, { open: true });
    assert.deepEqual((await h.round()).failed, [id]);
    const error = readCursor(h.paths, id)!.error ?? "";
    assert.match(error, /gave a bad event/);
    assert.doesNotMatch(error, hidden, JSON.stringify(error));
    const why = readTriggerLog(h.paths).find((line) => line.decision === "failed")?.why ?? "";
    assert.doesNotMatch(why, hidden, JSON.stringify(why));
    const logged = h.lines.find((line) => line.includes("the poll failed")) ?? "";
    assert.match(logged, /gave a bad event/);
    assert.doesNotMatch(logged, hidden, JSON.stringify(logged));
  });

  it("waits as long as the source asks when its failure answer names a wait", async () => {
    const h = triggerHome();
    const id = (await h.on()).triggers[0]!.id;
    h.w.set((state) => {
      state.waitFor = 1800;
    });
    const report = await h.round();
    assert.deepEqual(report.failed, [id]);
    const cursor = readCursor(h.paths, id)!;
    assert.match(cursor.error ?? "", /the world asks for a wait/);
    assert.equal(Date.parse(cursor.nextAt!) - h.now().getTime(), 1800_000);
  });

  it("fails a poll whose answer has a null cursor, and claims nothing of it", async () => {
    const h = triggerHome();
    const id = (await h.on()).triggers[0]!.id;
    const before = readCursor(h.paths, id)!.cursor;
    h.w.set((state) => {
      state.nullCursor = true;
    });
    h.w.touch(1, { open: true });
    assert.deepEqual((await h.round()).failed, [id]);
    assert.deepEqual(readCursor(h.paths, id)!.cursor, before);
    assert.deepEqual(listClaims(h.paths), []);
  });

  it("is not due before its next poll", async () => {
    const h = triggerHome();
    await h.on();
    h.w.touch(1, { open: true });
    const report = await round(h.paths, { launch: h.launch, tell: h.tell, log: () => {}, now: h.now() });
    assert.deepEqual(report.polled, []);
  });
});

describe("the rest of the ways around the claim", () => {
  const AGENT = { by: "agent", through: { kind: "agent", program: "claude" } } as const;
  const failed = (h: TriggerHome, runId: string) => {
    const at = new Date().toISOString();
    plantState(h.paths, { runId, status: "failed", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [] });
  };
  const startOne = async (h: TriggerHome) => {
    await h.on();
    h.w.touch(1, { open: true });
    await h.round();
    return runOf(h, 1)!;
  };

  it("goes on with the same run on a resume, and a rerun --reuse joins the claim as a rerun does", async () => {
    const h = triggerHome();
    const runId = await startOne(h);
    failed(h, runId);
    const before = readClaim(h.paths, key(1));
    const resumed = resumeRun(h.paths, h.launch, runId, PERSON, { choice: "same" });
    assert.ok("resumed" in resumed, JSON.stringify(resumed).slice(0, 400));
    assert.deepEqual(h.launched, [`start ${runId}`, `resume ${runId}`]);
    assert.deepEqual(listRuns(h.paths).map((run) => run.record.runId), [runId], "a resume makes no second run");
    assert.deepEqual(readClaim(h.paths, key(1)), before, "a resume leaves the claim as it was");
    failed(h, runId);
    assert.throws(() => rerunRun(h.paths, h.launch, runId, { place: "none", reuse: true, who: AGENT }), { code: "needs_person" });
    const again = rerunRun(h.paths, h.launch, runId, { place: "none", reuse: true, who: PERSON });
    const claim = readClaim(h.paths, key(1))!;
    assert.equal(claim.runId, runId, "the first run keeps the claim");
    assert.deepEqual(claim.again.map((entry) => entry.runId), [again.runId]);
  });

  it("keeps the claim rules on a rerun of an event run after the workflow lost its meta.on", async () => {
    const h = triggerHome();
    const runId = await startOne(h);
    failed(h, runId);
    const file = loadRecord(h.paths, runId)!.file;
    writeFileSync(file, `export const meta = ${JSON.stringify({ name: "fix", description: "no on now", place: "none", inputs: { event: { type: "json" } } })}\nreturn 'ok'\n`);
    approveWorkflow(h.paths, file, readFileSync(file, "utf8"), PERSON);
    assert.throws(() => rerunRun(h.paths, h.launch, runId, { place: "none", who: AGENT }), { code: "needs_person" });
    assert.equal(listRuns(h.paths).length, 1, "the agent's rerun made no run");
    const again = rerunRun(h.paths, h.launch, runId, { place: "none", who: PERSON });
    assert.deepEqual(readClaim(h.paths, key(1))!.again.map((entry) => entry.runId), [again.runId], "the person's rerun joins the claim");
  });

  it("runs a workflow with on that a run calls through workflow() inside that run, with no claim and no run of its own", async () => {
    const h = triggerHome();
    h.workflow("fix", { source: "world", watch: h.w.watch() }, {}, "return 'fixed ' + args.event.key");
    writeFileSync(
      join(h.projectDir, ".sous", "workflows", "outer.js"),
      `export const meta = { name: 'outer', description: 'calls fix', place: 'none', inputs: { item: { type: 'json' } } }\nreturn await workflow('fix', { event: args.item })\n`,
    );
    const { runner } = fakeRunner(() => "unused");
    const workers = inProcess({ inner: runner });
    const item = { id: "world-1-matched-1", key: key(1), kind: "matched", at: "2026-11-26T10:00:01.000Z", url: "https://world.test/items/1", actor: { name: "me", trust: "self" }, item: { id: 1 }, text: { title: "item 1" } };
    const record = startRun(h.paths, workers.launch, { who: PERSON, workflow: "outer", projectDir: h.projectDir, inputs: { item } });
    const result = await workers.ended(record.runId);
    assert.equal(result?.status, "completed");
    assert.equal(result?.result, `fixed ${key(1)}`);
    assert.deepEqual(listRuns(h.paths).map((run) => run.record.runId), [record.runId]);
    assert.equal(readClaim(h.paths, key(1)), undefined, "the call is the calling run's work, which claims nothing");
  });

  it("keeps every claim when sous removes, prunes or discards the runs, so the item does not start again", async () => {
    const h = triggerHome();
    const first = await startOne(h);
    h.w.touch(2, { open: true });
    await h.round();
    const second = runOf(h, 2)!;
    done(h, first);
    done(h, second);
    const claims = listClaims(h.paths);
    assert.deepEqual(discardRun(h.paths, first, PERSON, { remove: true }), []);
    removeRun(h.paths, first, PERSON);
    assert.deepEqual(pruneRuns(h.paths, 0, PERSON, new Date(Date.now() + 86_400_000)), [second]);
    assert.deepEqual(listRuns(h.paths), []);
    assert.deepEqual(listClaims(h.paths), claims);
    for (const id of [1, 2]) {
      h.w.touch(id, { open: false });
      h.w.touch(id, { open: true });
    }
    await h.round();
    assert.deepEqual(started(h), [first, second]);
  });

  it("keeps the claim when the workflow is renamed, the project folder moves, and the trigger is turned on again there", async () => {
    const h = triggerHome();
    const runId = await startOne(h);
    await turnOff(h.paths, { workflow: "fix", projectDir: h.projectDir, who: PERSON });
    const moved = `${h.projectDir}-moved`;
    renameSync(h.projectDir, moved);
    rmSync(join(moved, ".sous", "workflows", "fix.js"));
    writeFileSync(join(moved, ".sous", "workflows", "mend.js"), workflowText("mend", { source: "world", watch: h.w.watch() }));
    await h.on({ workflow: "mend", projectDir: moved });
    h.w.touch(1, { open: false });
    h.w.touch(1, { open: true });
    h.w.touch(2, { open: true });
    await h.round();
    assert.equal(runOf(h, 1), runId);
    const mended = runOf(h, 2)!;
    assert.equal(loadRecord(h.paths, mended)?.workflow, "mend");
    assert.deepEqual(started(h), [runId, mended]);
  });
});
