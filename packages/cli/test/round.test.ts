// The round, in-process on a temp home and a temp project: which entries fire and with what, the
// hold, the skip test on the last run with its exact reasons, a start that throws, one entry whose
// last run cannot be read, the last 20 skips, and a schedule turned off while the round runs. Also
// the list's line and --json for a last run that cannot be read. Then the guards under the lock
// against a turn-on, a turn-off or another process during the round, the skip of an error with and
// without its minute, the id of a run whose lastRun write throws, and a thrown value that is not an
// Error.
//
// sous schedule on reads the real clock, so each test reads handled back from schedule-state.json
// and adds to it. The file runs in Tokyo time, which has no daylight saving, so "0 * * * *"
// matches the top of each hour in UTC too.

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

const stateFile = (p: Place) => join(p.home.home, "schedule-state.json");
const all = (p: Place) => (JSON.parse(readFileSync(stateFile(p), "utf8")) as { schedules: Entry[] }).schedules;
const entryOf = (p: Place, name: string) => all(p).find((e) => e.workflow === name)!;
const handledOf = (p: Place, name: string) => Date.parse(entryOf(p, name).handled);

/** Changes the entries of schedule-state.json by hand. */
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

test("a missing schedule-state.json fires nothing and writes nothing", async (t) => {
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

test("an entry turned on again with another block after the round read it, with its file put back, fires nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "on", "digest");
  const first = entryOf(p, "digest");
  const now = Math.max(handledOf(p, "scout"), Date.parse(first.handled)) + 3 * HOUR;
  let accepted: Entry | undefined;
  const calls: Fire[] = [];
  const deps: RoundDeps = {
    start(fire) {
      calls.push(fire);
      // The round has read both entries. digest is turned on with another block, and then its file
      // goes back as it was, so the hold test on the hash the round read passes.
      write(p, "digest", flow(...HOURLY, "  inputs: { label: feature }"));
      turn(p, "on", "digest");
      write(p, "digest", flow(...HOURLY));
      accepted = entryOf(p, "digest");
      return `run-${calls.length}`;
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.deepEqual(
    calls.map((c) => c.workflow),
    ["scout"],
  );
  assert.notEqual(accepted!.hash, first.hash);
  assert.deepEqual(entryOf(p, "digest"), accepted, "the round leaves the entry as the turn-on wrote it");
});

test("an entry another process handled at the minute after the round read it fires nothing", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "on", "digest");
  const now = Math.max(handledOf(p, "scout"), handledOf(p, "digest")) + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const calls: Fire[] = [];
  const deps: RoundDeps = {
    start(fire) {
      calls.push(fire);
      // The round has read both entries. Another process marks digest's minute, as its round would.
      edit(p, (entries) => (entries.find((e) => e.workflow === "digest")!.handled = minute));
      return `run-${calls.length}`;
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.deepEqual(
    calls.map((c) => c.workflow),
    ["scout"],
  );
  const digest = entryOf(p, "digest");
  assert.equal(digest.handled, minute);
  assert.equal(digest.lastRun, undefined);
  assert.equal(digest.skips, undefined);
});

test("a last run whose record does not parse moves handled to the minute, so a round 30 seconds later adds no skip", async (t) => {
  const p = place(t);
  const id = badRun(p, "20261206-150000-bad");
  const handled = hourlyWithLastRun(p, id);
  const now = handled + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(now), deps), []);
  assert.equal(entryOf(p, "scout").handled, minute);
  assert.deepEqual(await round(p.home, new Date(now + 30_000), deps), []);
  assert.deepEqual(calls, []);
  const entry = entryOf(p, "scout");
  assert.equal(entry.handled, minute);
  assert.deepEqual(entry.skips, [{ at: iso(now), minute, reason: badMessage() }]);
});

test("an entry whose file cannot be read gets one skip in a minute, at the start of now's minute", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  const handled = handledOf(p, "scout");
  // A folder in the file's place: the round finds the file, and reading it throws before the round
  // has a cron minute, as root too.
  const file = join(p.project, ".sous", "workflows", "scout.md");
  rmSync(file);
  mkdirSync(file);
  let reason = "";
  try {
    readFileSync(file, "utf8");
  } catch (error) {
    reason = (error as Error).message;
  }
  assert.match(reason, /EISDIR/);
  const base = handled + 3 * HOUR;
  const { calls, deps } = stub();
  for (const ms of [base + 1000, base + 31_000, base + MINUTE + 1000]) assert.deepEqual(await round(p.home, new Date(ms), deps), []);
  assert.deepEqual(calls, []);
  const entry = entryOf(p, "scout");
  assert.deepEqual(entry.skips, [
    { at: iso(base + 1000), minute: iso(base), reason },
    { at: iso(base + MINUTE + 1000), minute: iso(base + MINUTE), reason },
  ]);
  assert.equal(entry.handled, iso(handled), "with no cron minute, handled does not move");
});

/** Turns scout and digest on with an hourly block, then changes digest's block, so the round holds digest. Gives digest's entry. */
function heldDigest(p: Place): Entry {
  write(p, "scout", flow(...HOURLY));
  write(p, "digest", flow(...HOURLY));
  turn(p, "on", "scout");
  turn(p, "on", "digest");
  write(p, "digest", flow("on:", '  schedule: "30 * * * *"'));
  return entryOf(p, "digest");
}

test("a held entry turned off after the round read it keeps its handled", async (t) => {
  const p = place(t);
  const digest = heldDigest(p);
  const now = Math.max(handledOf(p, "scout"), Date.parse(digest.handled)) + 3 * HOUR;
  const calls: Fire[] = [];
  const deps: RoundDeps = {
    start(fire) {
      calls.push(fire);
      turn(p, "off", "digest");
      return `run-${calls.length}`;
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.deepEqual(
    calls.map((c) => c.workflow),
    ["scout"],
  );
  assert.deepEqual(entryOf(p, "digest"), { ...digest, on: false });
});

test("a held entry turned on again with its new block after the round read it keeps what the turn-on wrote", async (t) => {
  const p = place(t);
  const digest = heldDigest(p);
  const now = Math.max(handledOf(p, "scout"), Date.parse(digest.handled)) + 3 * HOUR;
  let accepted: Entry | undefined;
  const calls: Fire[] = [];
  const deps: RoundDeps = {
    start(fire) {
      calls.push(fire);
      turn(p, "on", "digest");
      accepted = entryOf(p, "digest");
      return `run-${calls.length}`;
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), ["run-1"]);
  assert.notEqual(accepted!.hash, digest.hash);
  assert.deepEqual(entryOf(p, "digest"), accepted);
});

test("a held entry whose handled is after now's minute keeps it", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  write(p, "scout", flow("on:", '  schedule: "30 * * * *"'));
  const now = handledOf(p, "scout") + 3 * HOUR + 30_500;
  const later = iso(Math.floor(now / MINUTE) * MINUTE + MINUTE);
  edit(p, (entries) => (entries[0]!.handled = later));
  const { calls, deps } = stub();
  assert.deepEqual(await round(p.home, new Date(now), deps), []);
  assert.deepEqual(calls, []);
  assert.equal(entryOf(p, "scout").handled, later);
});

/** A run id whose JSON throws `thrown`, so the round's write of lastRun throws after the start. */
function idThatWillNotWrite(thrown: unknown): string {
  const id = Object.assign(new String("run-1"), {
    toJSON(): never {
      throw thrown;
    },
  });
  return id as unknown as string;
}

test("a run that started is in the round's result when the write of lastRun throws, and the entry gets the write's error as a skip", async (t) => {
  // A lock held by a live process would make the write wait 20 seconds, and the skip after it as
  // long again. An id whose JSON throws makes the same write throw at once, and the skip after it
  // still writes, since it does not hold the id.
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  const now = handledOf(p, "scout") + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const id = idThatWillNotWrite(new Error("the write failed"));
  const ids = await round(p.home, new Date(now), { start: () => id });
  assert.equal(ids.length, 1);
  assert.equal(ids[0], id);
  const entry = entryOf(p, "scout");
  assert.deepEqual(entry.skips, [{ at: iso(now), minute, reason: "the write failed" }]);
  assert.equal(entry.lastRun, undefined);
  assert.equal(entry.handled, minute);
});

test("a start that throws a string gives the string in the skip's reason", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  const now = handledOf(p, "scout") + 3 * HOUR;
  const minute = iso(topOfHour(now));
  const deps: RoundDeps = {
    start() {
      throw "no worktree";
    },
  };
  assert.deepEqual(await round(p.home, new Date(now), deps), []);
  assert.deepEqual(entryOf(p, "scout").skips, [{ at: iso(now), minute, reason: "The run could not start: no worktree" }]);
});

test("an entry whose work throws a string gives the string as the skip's reason", async (t) => {
  const p = place(t);
  write(p, "scout", flow(...HOURLY));
  turn(p, "on", "scout");
  const now = handledOf(p, "scout") + 3 * HOUR;
  const minute = iso(topOfHour(now));
  await round(p.home, new Date(now), { start: () => idThatWillNotWrite("the write failed") });
  assert.deepEqual(entryOf(p, "scout").skips, [{ at: iso(now), minute, reason: "the write failed" }]);
});
