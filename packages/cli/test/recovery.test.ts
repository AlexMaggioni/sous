// Recovery, in-process through the round on a temp home: the first round that sees the runs, a
// seen run that dies and resumes, the minute between two resumes, the bound of three and its note,
// a run that stopped or ended, a helper on its own, a resume that throws, a round with no resume, a
// recovery.json that does not parse, a run folder that went away, a run the round fired, a
// schedules.json that does not parse, a run stopped while another resumes, and a round with
// nothing to change.
//
// A running record has this process's pid. An interrupted one has the pid of a process that ended.
// The stub resume records each id and gives the record this process's pid again, as a new worker.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Problem } from "../src/errors.js";
import { homePaths, type HomePaths } from "../src/home.js";
import { round, schedule, type RoundDeps } from "../src/schedules.js";
import { shownStatus } from "../src/show.js";
import { createRun, readRecord, readThread, runPaths, updateRecord, type RunRecord } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";

const MINUTE = 60_000;
const T0 = Date.parse("2026-12-06T06:00:00.000Z");
const at = (ms: number) => new Date(ms);
const iso = (ms: number) => new Date(ms).toISOString();

/** A temp home, removed after the test. */
function tempHome(t: { after(fn: () => void): void }): HomePaths {
  const root = mkdtempSync(join(tmpdir(), "sous-recovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return homePaths(join(root, "home"));
}

/** The pid of a process that has ended. */
function deadPid(): number {
  const pid = spawnSync(process.execPath, ["-e", ""]).pid;
  assert.ok(pid);
  return pid;
}

/** Makes a run on the home with `extra` on its record, running in this process unless `extra` says otherwise, and gives its id. */
function makeRun(home: HomePaths, id: string, extra: Partial<RunRecord> = {}): string {
  const record: RunRecord = { id, status: "running", pid: process.pid, createdAt: "2026-12-06T06:00:05.000Z", projectDir: home.home, folder: home.home, place: "folder", inputs: {}, brief: "Look.", team: promptTeam(), agents: {}, ...extra };
  createRun(runPaths(home, id), record);
  return id;
}

/** Makes the run's worker gone: its record keeps running with the pid of a process that ended. */
function kill(home: HomePaths, id: string): void {
  const pid = deadPid();
  updateRecord(runPaths(home, id), (record) => (record.pid = pid));
}

const statusOf = (home: HomePaths, id: string) => shownStatus(readRecord(runPaths(home, id))!);

/** The notes in the run's thread, in order. */
function notes(home: HomePaths, id: string): string[] {
  return readThread(runPaths(home, id)).flatMap((item) => ("note" in item ? [item.note] : []));
}

const resumedNote = (count: number) => `The run's worker stopped, so sous resumed the run (${count} of 3).`;
const stopNote = (id: string) => `sous resumed this run 3 times after its worker stopped, and stops trying. Run sous resume ${id} to try again.`;

const recoveryFile = (home: HomePaths) => join(home.home, "recovery.json");

interface Recovery {
  seen: string[];
  resumes: Record<string, { count: number; last: string }>;
}

function recovery(home: HomePaths): Recovery {
  assert.ok(existsSync(recoveryFile(home)), "the round wrote recovery.json");
  return JSON.parse(readFileSync(recoveryFile(home), "utf8")) as Recovery;
}

/** A deps whose start fires nothing and whose resume records each id and gives the record this process's pid. */
function stub(home: HomePaths): { resumed: string[]; deps: RoundDeps } {
  const resumed: string[] = [];
  return {
    resumed,
    deps: {
      start() {
        throw new Error("no schedule fires in this test");
      },
      async resume(id) {
        resumed.push(id);
        updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
      },
    },
  };
}

test("the first round resumes nothing, and keeps the running run in seen and not the interrupted one", async (t) => {
  const home = tempHome(t);
  const running = makeRun(home, "20261206-150000-aaaa");
  const interrupted = makeRun(home, "20261206-150000-bbbb", { pid: deadPid() });
  assert.equal(statusOf(home, interrupted), "interrupted");
  const { resumed, deps } = stub(home);
  assert.deepEqual(await round(home, at(T0), deps), []);
  assert.deepEqual(resumed, []);
  assert.deepEqual(recovery(home), { seen: [running], resumes: {} });
});

test("a run seen running and then interrupted resumes once, with the note (1 of 3) and its count and time", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  kill(home, id);
  await round(home, at(T0 + MINUTE), deps);
  assert.deepEqual(resumed, [id]);
  assert.equal(notes(home, id).at(-1), resumedNote(1));
  assert.deepEqual(recovery(home).resumes[id], { count: 1, last: iso(T0 + MINUTE) });
  assert.equal(statusOf(home, id), "running");
});

test("a run that dies again resumes only once a minute passed since the last resume", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  kill(home, id);
  await round(home, at(T0 + MINUTE), deps);
  assert.deepEqual(resumed, [id]);
  kill(home, id);
  await round(home, at(T0 + MINUTE + 30_000), deps);
  assert.deepEqual(resumed, [id], "30 seconds after the last resume, no resume");
  assert.equal(recovery(home).resumes[id]!.count, 1);
  await round(home, at(T0 + 2 * MINUTE), deps);
  assert.deepEqual(resumed, [id, id]);
  assert.equal(notes(home, id).at(-1), resumedNote(2));
  assert.deepEqual(recovery(home).resumes[id], { count: 2, last: iso(T0 + 2 * MINUTE) });
});

test("after three resumes, the next death gets the stop note once and no resume, and the run stays interrupted", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  for (let k = 1; k <= 3; k++) {
    kill(home, id);
    await round(home, at(T0 + k * MINUTE), deps);
    assert.equal(resumed.length, k);
    assert.equal(notes(home, id).at(-1), resumedNote(k));
  }
  assert.deepEqual(recovery(home).seen, [id], "the run that took its third resume stays in seen");
  kill(home, id);
  for (let k = 4; k <= 6; k++) await round(home, at(T0 + k * MINUTE), deps);
  assert.equal(resumed.length, 3);
  assert.deepEqual(notes(home, id), [resumedNote(1), resumedNote(2), resumedNote(3), stopNote(id)]);
  assert.equal(statusOf(home, id), "interrupted");
  assert.deepEqual(recovery(home), { seen: [], resumes: { [id]: { count: 3, last: iso(T0 + 3 * MINUTE) } } });
});

test("a seen run that became stopped and one that became done never resume, and leave seen and resumes", async (t) => {
  const home = tempHome(t);
  const stopped = makeRun(home, "20261206-150000-aaaa");
  const done = makeRun(home, "20261206-150000-bbbb");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  kill(home, stopped);
  kill(home, done);
  await round(home, at(T0 + MINUTE), deps);
  assert.deepEqual([...resumed].sort(), [stopped, done].sort());
  assert.deepEqual(Object.keys(recovery(home).resumes).sort(), [stopped, done].sort());
  const gone = deadPid();
  updateRecord(runPaths(home, stopped), (record) => Object.assign(record, { status: "stopped", pid: gone }));
  updateRecord(runPaths(home, done), (record) => Object.assign(record, { status: "done", pid: gone }));
  await round(home, at(T0 + 2 * MINUTE), deps);
  await round(home, at(T0 + 3 * MINUTE), deps);
  assert.equal(resumed.length, 2);
  assert.deepEqual(recovery(home), { seen: [], resumes: {} });
});

test("an interrupted helper resumes on its own, and its running starter does not", async (t) => {
  const home = tempHome(t);
  const starter = makeRun(home, "20261206-150000-aaaa");
  const helper = makeRun(home, "20261206-150001-bbbb", { parent: { run: starter, member: "main", name: "scout" } });
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  assert.deepEqual(recovery(home).seen.sort(), [starter, helper].sort());
  kill(home, helper);
  await round(home, at(T0 + MINUTE), deps);
  assert.deepEqual(resumed, [helper]);
  assert.equal(notes(home, helper).at(-1), resumedNote(1));
  assert.deepEqual(notes(home, starter), []);
});

test("a resume that throws adds its note, and the next run still resumes", async (t) => {
  const home = tempHome(t);
  const first = makeRun(home, "20261206-150000-aaaa");
  const second = makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const deps: RoundDeps = {
    start() {
      throw new Error("no schedule fires in this test");
    },
    async resume(id) {
      resumed.push(id);
      if (resumed.length === 1) throw new Problem("boom");
      updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
    },
  };
  await round(home, at(T0), deps);
  kill(home, first);
  kill(home, second);
  assert.deepEqual(await round(home, at(T0 + MINUTE), deps), []);
  assert.equal(resumed.length, 2);
  const [failed, ok] = resumed as [string, string];
  assert.deepEqual([failed, ok].sort(), [first, second].sort());
  assert.deepEqual(notes(home, failed), [resumedNote(1), "sous could not resume the run: boom"]);
  assert.deepEqual(notes(home, ok), [resumedNote(1)]);
  assert.equal(statusOf(home, ok), "running");
});

test("a round with no resume writes no recovery.json and no recovery.lock, and one with it does", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  const lock = join(home.home, "recovery.lock");
  const start = () => {
    throw new Error("no schedule fires in this test");
  };
  await round(home, at(T0), { start });
  await round(home, at(T0 + MINUTE), { start });
  assert.equal(existsSync(recoveryFile(home)), false);
  assert.equal(existsSync(lock), false);
  await round(home, at(T0 + 2 * MINUTE), stub(home).deps);
  assert.equal(existsSync(recoveryFile(home)), true);
  assert.equal(existsSync(lock), false, "the round lets go of the lock");
});

test("a recovery.json that does not parse makes the round throw a Problem that names it", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  mkdirSync(home.home, { recursive: true });
  const BAD = "{ not json";
  writeFileSync(recoveryFile(home), BAD);
  let parse = "";
  try {
    JSON.parse(BAD);
  } catch (error) {
    parse = (error as Error).message;
  }
  const { deps } = stub(home);
  await assert.rejects(round(home, at(T0), deps), (error: unknown) => {
    assert.ok(error instanceof Problem, String(error));
    assert.equal(error.message, `${recoveryFile(home)} cannot be read: ${parse.replace(/\.$/, "")}.`);
    return true;
  });
  assert.equal(readFileSync(recoveryFile(home), "utf8"), BAD);
});

test("a seen run whose folder was removed leaves seen and resumes, and the other run still resumes", async (t) => {
  const home = tempHome(t);
  const removed = makeRun(home, "20261206-150000-aaaa");
  const other = makeRun(home, "20261206-150000-bbbb");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  kill(home, removed);
  kill(home, other);
  await round(home, at(T0 + MINUTE), deps);
  assert.deepEqual(Object.keys(recovery(home).resumes).sort(), [removed, other].sort());
  rmSync(runPaths(home, removed).dir, { recursive: true, force: true });
  kill(home, other);
  await round(home, at(T0 + 2 * MINUTE), deps);
  assert.deepEqual(resumed.filter((id) => id === other).length, 2);
  assert.deepEqual(recovery(home), { seen: [other], resumes: { [other]: { count: 2, last: iso(T0 + 2 * MINUTE) } } });
});

test("a run that the round fires is in seen after that same round", async (t) => {
  const home = tempHome(t);
  const project = join(home.home, "..", "project");
  mkdirSync(join(project, ".sous", "workflows"), { recursive: true });
  const flow = ["---", "on:", '  schedule: "* * * * *"', "team:", "  scout:", "    to: [done]", "---", "Look.", ""].join("\n");
  writeFileSync(join(project, ".sous", "workflows", "scout.md"), flow);
  const said: string[] = [];
  assert.equal(
    schedule(home, ["on", "scout"], false, project, (text) => said.push(text)),
    0,
    said.join("\n"),
  );
  const fired = "20261206-150000-cccc";
  const deps: RoundDeps = {
    start() {
      return makeRun(home, fired);
    },
    async resume() {
      throw new Error("nothing resumes in this test");
    },
  };
  assert.deepEqual(await round(home, new Date(Date.now() + 10 * MINUTE), deps), [fired]);
  assert.deepEqual(recovery(home).seen, [fired]);
});

test("a schedules.json that does not parse still lets recovery resume, and then the round throws its Problem", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  kill(home, id);
  const schedules = join(home.home, "schedules.json");
  writeFileSync(schedules, "{ not json");
  await assert.rejects(round(home, at(T0 + MINUTE), deps), (error: unknown) => {
    assert.ok(error instanceof Problem, String(error));
    assert.ok(error.message.startsWith(`${schedules} cannot be read: `), error.message);
    return true;
  });
  assert.deepEqual(resumed, [id]);
  assert.equal(notes(home, id).at(-1), resumedNote(1));
});

test("a run stopped after recovery decided to resume it, and before its turn, is not resumed", async (t) => {
  // Two runs are on the round's list. The resume of the first stops the second, so the second turns
  // stopped between step 1, which put it on the list, and its turn in step 2.
  const home = tempHome(t);
  const a = makeRun(home, "20261206-150000-aaaa");
  const b = makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const deps: RoundDeps = {
    start() {
      throw new Error("no schedule fires in this test");
    },
    async resume(id) {
      resumed.push(id);
      updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
      const other = id === a ? b : a;
      updateRecord(runPaths(home, other), (record) => (record.status = "stopped"));
    },
  };
  await round(home, at(T0), deps);
  kill(home, a);
  kill(home, b);
  await round(home, at(T0 + MINUTE), deps);
  assert.equal(resumed.length, 1);
  const [first] = resumed as [string];
  const second = first === a ? b : a;
  assert.equal(statusOf(home, second), "stopped");
  assert.deepEqual(notes(home, second), []);
  assert.deepEqual(notes(home, first), [resumedNote(1)]);
});

test("a round with nothing to change leaves recovery.json as it was", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { deps } = stub(home);
  await round(home, at(T0), deps);
  assert.deepEqual(recovery(home), { seen: [id], resumes: {} });
  const bytes = readFileSync(recoveryFile(home), "utf8");
  const before = statSync(recoveryFile(home));
  // A rewrite now would give the file a later mtime and a new inode.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await round(home, at(T0 + MINUTE), deps);
  await round(home, at(T0 + 2 * MINUTE), deps);
  const after = statSync(recoveryFile(home));
  assert.equal(readFileSync(recoveryFile(home), "utf8"), bytes);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.ino, before.ino);
});
