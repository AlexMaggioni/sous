import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import { bootId } from "../../../src/process-alive.js";
import { daemonMain, tick } from "../../../src/runs/service.js";
import { loadRecord } from "../../../src/runs/records.js";
import { readClaim } from "../../../src/runs/triggers/items.js";
import { plantState } from "../../../src/testing.js";
import { triggerHome, type TriggerHome } from "../../helpers/triggers.js";

// The service runs a round after each tick, and resumes a trigger's run that a crash cut off,
// since no person watches it. A person's run that a crash cut off waits for them, as before.

async function cutOffRun(h: TriggerHome): Promise<string> {
  await h.on();
  h.w.touch(1, { open: true });
  await h.round();
  const runId = readClaim(h.paths, "world/item/1")!.runId;
  const at = new Date().toISOString();
  // The state says running, and no worker is alive: a crash cut the run off.
  plantState(h.paths, { runId, status: "running", startedAt: at, updatedAt: at, agents: [], logs: [], phases: [], script: readFileSync(loadRecord(h.paths, runId)!.file, "utf8") });
  return runId;
}

function ticks(h: TriggerHome, count: number): void {
  for (let n = 0; n < count; n++) tick(h.paths, h.launch, { now: new Date(Date.now() + n * 60_000), log: (line) => h.lines.push(line), notify: h.tell });
}

describe("a trigger's run that a crash cut off", () => {
  it("resumes by itself twice at most, then waits for the person", async () => {
    const h = triggerHome();
    const runId = await cutOffRun(h);
    ticks(h, 4);
    assert.deepEqual(h.launched.filter((line) => line.startsWith("resume")), [`resume ${runId}`, `resume ${runId}`]);
    assert.equal(h.told.filter((line) => line.startsWith("fix was cut off")).length, 1);
    assert.ok(h.lines.some((line) => line.includes("try 2 of 2")));
  });

  it("counts its crash tries apart from the resumes after a usage limit", async () => {
    const h = triggerHome();
    const runId = await cutOffRun(h);
    const lastAt = new Date(Date.now() - 3600_000).toISOString();
    writeFileSync(h.paths.daemonState, JSON.stringify({ fired: {}, resumes: { [runId]: { count: 3, lastAt } } }));
    ticks(h, 4);
    assert.deepEqual(h.launched.filter((line) => line.startsWith("resume")), [`resume ${runId}`, `resume ${runId}`]);
    const saved = JSON.parse(readFileSync(h.paths.daemonState, "utf8")) as { resumes: Record<string, { count: number; crashes?: number }> };
    assert.deepEqual([saved.resumes[runId]?.count, saved.resumes[runId]?.crashes], [3, 2]);
  });

  it("waits for the person when the config says so", async () => {
    const h = triggerHome({ config: { triggers: { resumeInterrupted: false } } });
    const runId = await cutOffRun(h);
    ticks(h, 2);
    assert.deepEqual(h.launched, [`start ${runId}`]);
    assert.equal(h.told.filter((line) => line.startsWith("fix was cut off")).length, 1);
  });

  it("waits for the person when its workflow changed since it started", async () => {
    const h = triggerHome();
    const runId = await cutOffRun(h);
    const file = loadRecord(h.paths, runId)!.file;
    writeFileSync(file, readFileSync(file, "utf8").replace("return 'ok'", "return 'edited'"));
    ticks(h, 2);
    assert.deepEqual(h.launched, [`start ${runId}`]);
  });
});

describe("the service", () => {
  it("refuses to start while another service runs", async () => {
    const h = triggerHome();
    writeFileSync(h.paths.daemonPid, JSON.stringify({ pid: process.ppid, boot: bootId() }));
    await assert.rejects(daemonMain(h.paths, h.launch, { everyMs: 100 }), /the service already runs \(pid \d+\)/);
  });

  it("takes over the pid file of a service that is gone, runs a round after a tick, and gives the file back", async () => {
    const h = triggerHome();
    await h.on({ now: new Date(Date.now() - 3600_000) });
    h.w.touch(1, { open: true });
    writeFileSync(h.paths.daemonPid, JSON.stringify({ pid: 999_999, boot: bootId() }));
    const service = daemonMain(h.paths, h.launch, { everyMs: 100, round: { log: () => {}, tell: h.tell } });
    for (let waited = 0; !h.launched.length && waited < 10_000; waited += 100) await new Promise((done) => setTimeout(done, 100));
    process.emit("SIGTERM");
    await service;
    assert.deepEqual(h.launched, [`start ${readClaim(h.paths, "world/item/1")!.runId}`]);
    assert.equal(existsSync(h.paths.daemonPid), false);
  });
});
