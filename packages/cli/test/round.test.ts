// The round, in-process on a temp home and a temp project: which entries fire and with what, the
// hold, the skip test on the last run with its exact reasons, a start that throws, one entry whose
// last run cannot be read, the last 20 skips, and a schedule turned off while the round runs. Also
// the list's line and --json for a last run that cannot be read.
//
// sous schedule on reads the real clock, so each test reads handled back from schedules.json and
// adds to it. The file runs in Tokyo time, which has no daylight saving, so "0 * * * *" matches
// the top of each hour in UTC too.

process.env.TZ = "Asia/Tokyo";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Problem } from "../src/errors.js";
import { homePaths, type HomePaths } from "../src/home.js";
import { round, schedule, type Fire, type RoundDeps } from "../src/schedules.js";
import { shownStatus } from "../src/show.js";
import { createRun, readRecord, runPaths, type RunRecord } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";
import type { Entry } from "./helpers/schedules.js";

const HOUR = 3_600_000;
const MINUTE = 60_000;
const HOURLY = ["on:", '  schedule: "0 * * * *"'];

/** The start of the hour of `ms`, which "0 * * * *" matches. */
const topOfHour = (ms: number) => Math.floor(ms / HOUR) * HOUR;
const iso = (ms: number) => new Date(ms).toISOString();

interface Place {
  home: HomePaths;
  project: string;
}

/** A temp home and a temp project with a .sous/workflows folder, both removed after the test. */
function place(t: { after(fn: () => void): void }): Place {
  const root = mkdtempSync(join(tmpdir(), "sous-round-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project");
  mkdirSync(join(project, ".sous", "workflows"), { recursive: true });
  return { home: homePaths(join(root, "home")), project };
}

/** A workflow with `on` as its on: block lines, one member, and the input label. */
function flow(...on: string[]): string {
  return ["---", "inputs:", "  label: { default: bug }", ...on, "team:", "  scout:", "    to: [done]", "---", "Look for {{label}} tickets.", ""].join("\n");
}

function write(p: Place, name: string, text: string): void {
  writeFileSync(join(p.project, ".sous", "workflows", `${name}.md`), text);
}

/** sous schedule on or off, in-process, in the project. */
function turn(p: Place, word: "on" | "off", name: string): void {
  const said: string[] = [];
  const code = schedule(p.home, [word, name], false, p.project, (text) => said.push(text));
  assert.equal(code, 0, said.join("\n"));
}

const stateFile = (p: Place) => join(p.home.home, "schedules.json");
const all = (p: Place) => (JSON.parse(readFileSync(stateFile(p), "utf8")) as { schedules: Entry[] }).schedules;
const entryOf = (p: Place, name: string) => all(p).find((e) => e.workflow === name)!;
const handledOf = (p: Place, name: string) => Date.parse(entryOf(p, name).handled);

/** Changes the entries of schedules.json by hand. */
function edit(p: Place, change: (entries: Entry[]) => void): void {
  const data = JSON.parse(readFileSync(stateFile(p), "utf8")) as { schedules: Entry[] };
  change(data.schedules);
  writeFileSync(stateFile(p), JSON.stringify(data, null, 2));
}

/** A deps whose start records each call and gives run-1, run-2 and so on. */
function stub(): { calls: Fire[]; deps: RoundDeps } {
  const calls: Fire[] = [];
  return {
    calls,
    deps: {
      start(fire) {
        calls.push(fire);
        return `run-${calls.length}`;
      },
    },
  };
}

/** Makes a run on the home with `extra` on its record, and gives its id. */
function lastRun(p: Place, id: string, extra: Partial<RunRecord>): string {
  const record: RunRecord = { id, status: "done", createdAt: "2026-12-06T06:00:05.000Z", projectDir: p.project, folder: p.project, place: "folder", workflow: { name: "scout", file: join(p.project, ".sous", "workflows", "scout.md") }, inputs: {}, brief: "Look.", team: promptTeam(), agents: {}, ...extra };
  createRun(runPaths(p.home, id), record);
  return id;
}

/** The pid of a process that has ended. */
function deadPid(): number {
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  assert.ok(pid);
  return pid;
}

/** Turns scout on with an hourly block, gives it `lastRun`, and gives its handled. */
function hourlyWithLastRun(p: Place, id: string): number {
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  edit(p, (entries) => (entries[0]!.lastRun = id));
  return handledOf(p, "scout");
}

test("a missing schedules.json fires nothing and writes nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(Date.now() + 24 * HOUR), deps), []);
  assert.deepEqual(calls, []);
  assert.equal(existsSync(stateFile(p)), false);
});

test("an entry that is off and a workflow never turned on fire nothing and write nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "off", "scout");
  const before = readFileSync(stateFile(p), "utf8");
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(handledOf(p, "scout") + 24 * HOUR), deps), []);
  assert.deepEqual(calls, []);
  assert.equal(readFileSync(stateFile(p), "utf8"), before);
});

test("a round at handled fires nothing, and one three hours on fires once for the last minute with the block", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY, "  inputs: { label: feature }", "  hands_off: true", "  overseer: reviewer"));
  turn(p, "on", "scout");
  const handled = handledOf(p, "scout");
  const before = readFileSync(stateFile(p), "utf8");
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(handled), deps), []);
  assert.deepEqual(calls, []);
  assert.equal(readFileSync(stateFile(p), "utf8"), before, "a round with no minute to fire writes nothing");

  const minute = iso(topOfHour(handled + 3 * HOUR));
  assert.deepEqual(await round(p.home, new Date(handled + 3 * HOUR), deps), ["run-1"]);
  const on = { schedule: "0 * * * *", inputs: { label: "feature" }, handsOff: true, overseer: "reviewer" };
  assert.deepEqual(calls, [{ project: p.project, workflow: "scout", on, minute }]);
  const entry = entryOf(p, "scout");
  assert.equal(entry.handled, minute);
  assert.equal(entry.lastRun, "run-1");
  assert.equal(entry.skips, undefined);
});

test("a second round at the same now fires nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  const now = new Date(handledOf(p, "scout") + 3 * HOUR + 20 * MINUTE);
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, now, deps), ["run-1"]);
  assert.deepEqual(await round(p.home, now, deps), []);
  assert.equal(calls.length, 1);
  assert.equal(entryOf(p, "scout").lastRun, "run-1");
});

test("a held entry fires nothing, and its handled becomes the start of now's minute", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  write(p, "scout", flow("on:", '  schedule: "30 * * * *"'));
  const now = handledOf(p, "scout") + 24 * HOUR + 30_500;
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(now), deps), []);
  assert.deepEqual(calls, []);
  const entry = entryOf(p, "scout");
  assert.equal(entry.handled, iso(Math.floor(now / MINUTE) * MINUTE));
  assert.equal(entry.on, true);
  assert.equal(entry.skips, undefined, "a hold is not a skip");
});

const skipping: Array<[string, () => Partial<RunRecord>, string]> = [
  ["running", () => ({ status: "running", pid: process.pid }), "is running."],
  ["waiting", () => ({ status: "waiting" }), "is waiting for you."],
  ["interrupted", () => ({ status: "running", pid: deadPid() }), "is interrupted."],
];

for (const [shown, extra, words] of skipping) {
  test(`a last run that is ${shown} gives a skip with its reason, and nothing fires`, async (t) => {
    const p = place(t);
    const id = lastRun(p, "20261206-150000-last", extra());
    assert.equal(shownStatus(readRecord(runPaths(p.home, id))!), shown);
    const handled = hourlyWithLastRun(p, id);
    const now = handled + 3 * HOUR + 12_345;
    const minute = iso(topOfHour(now));
    const { calls, deps } = stub();
    assert.deepEqual(await round(p.home, new Date(now), deps), []);
    assert.deepEqual(calls, []);
    const entry = entryOf(p, "scout");
    assert.deepEqual(entry.skips, [{ at: iso(now), minute, reason: `Its last run ${id} ${words}` }]);
    assert.equal(entry.handled, minute);
    assert.equal(entry.lastRun, id);
  });
}

for (const status of ["done", "failed", "stopped", "gone"] as const) {
  test(`a last run that is ${status} does not stop the next fire`, async (t) => {
    const p = place(t);
    const id = status === "gone" ? "20261206-150000-gone" : lastRun(p, "20261206-150000-last", { status });
    const handled = hourlyWithLastRun(p, id);
    const { calls, deps } = stub();
    assert.deepEqual(await round(p.home, new Date(handled + 3 * HOUR), deps), ["run-1"]);
    assert.equal(calls.length, 1);
    const entry = entryOf(p, "scout");
    assert.equal(entry.lastRun, "run-1");
    assert.equal(entry.skips, undefined);
  });
}

test("a start that throws gives the skip 'The run could not start' and leaves lastRun as it was", async (t) => {
  const p = place(t);
  const id = lastRun(p, "20261206-150000-last", { status: "done" });
  const handled = hourlyWithLastRun(p, id);
  const now = handled + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const deps: RoundDeps = {
    start() {
      throw new Problem("x");
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), []);
  const entry = entryOf(p, "scout");
  assert.deepEqual(entry.skips, [{ at: iso(now), minute, reason: "The run could not start: x" }]);
  assert.equal(entry.lastRun, id);
  assert.equal(entry.handled, minute);
});

const BAD = "{ not json";
/** The message JSON.parse gives on BAD, which readRecord throws. */
function badMessage(): string {
  try {
    JSON.parse(BAD);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("BAD parsed");
}

/** A run whose record does not parse. */
function badRun(p: Place, id: string): string {
  lastRun(p, id, {});
  writeFileSync(runPaths(p.home, id).record, BAD);
  return id;
}

test("a last run whose record does not parse gives that entry a skip, and the next entry still fires", async (t) => {
  const p = place(t);
  const id = badRun(p, "20261206-150000-bad");
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "on", "digest");
  edit(p, (entries) => (entries[0]!.lastRun = id));
  const now = Math.max(handledOf(p, "scout"), handledOf(p, "digest")) + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.deepEqual(
    calls.map((c) => [c.workflow, c.minute]),
    [["digest", minute]],
  );
  const scout = entryOf(p, "scout");
  assert.deepEqual(scout.skips, [{ at: iso(now), minute, reason: badMessage() }]);
  assert.equal(scout.lastRun, id);
  assert.equal(entryOf(p, "digest").lastRun, "run-1");
});

test("21 skips keep the last 20, oldest first", async (t) => {
  const p = place(t);
  const id = lastRun(p, "20261206-150000-last", { status: "running", pid: process.pid });
  const handled = hourlyWithLastRun(p, id);
  const { calls, deps } = stub();
  const made: Array<{ at: string; minute: string; reason: string }> = [];
  for (let k = 1; k <= 21; k++) {
    const now = handled + k * HOUR + 1000;
    assert.deepEqual(await round(p.home, new Date(now), deps), []);
    made.push({ at: iso(now), minute: iso(topOfHour(now)), reason: `Its last run ${id} is running.` });
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(entryOf(p, "scout").skips, made.slice(1));
});

test("an entry turned off after the round read it and before its lock fires nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "on", "digest");
  const digest = entryOf(p, "digest");
  const now = Math.max(handledOf(p, "scout"), Date.parse(digest.handled)) + 3 * HOUR;
  const calls: Fire[] = [];
  const deps: RoundDeps = {
    start(fire) {
      calls.push(fire);
      // The round has read both entries by now. digest goes off before the round locks it.
      turn(p, "off", "digest");
      return `run-${calls.length}`;
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.deepEqual(
    calls.map((c) => c.workflow),
    ["scout"],
  );
  const after = entryOf(p, "digest");
  assert.equal(after.on, false);
  assert.equal(after.handled, digest.handled, "the round leaves an entry that went off as it was");
  assert.equal(after.lastRun, undefined);
  assert.equal(after.skips, undefined);
});

test("the list shows a last run whose record does not parse as one that cannot be read", async (t) => {
  const p = place(t);
  const id = badRun(p, "20261206-150000-bad");
  hourlyWithLastRun(p, id);
  const lines: string[] = [];
  assert.equal(
    schedule(p.home, [], false, p.project, (text) => lines.push(text)),
    0,
  );
  assert.ok(lines[0]!.startsWith(`scout in ${p.project}, 0 * * * *: on, next at `), lines[0]);
  assert.ok(lines[0]!.endsWith(`. Its last run ${id} cannot be read.`), lines[0]);

  const json: string[] = [];
  assert.equal(
    schedule(p.home, [], true, p.project, (text) => json.push(text)),
    0,
  );
  const listed = JSON.parse(json.join("\n")) as { schedules: Array<{ lastRun?: unknown }> };
  assert.deepEqual(listed.schedules[0]!.lastRun, { id, status: "unreadable" });
});
