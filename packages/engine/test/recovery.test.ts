// Recovery (design 9.5), in this process on a temp home, carried from sous 0.2.0's packages/cli/test: the first
// look that sees the runs, a seen run that dies and resumes, the minute between two resumes, the
// bound of three and its note, a run that stopped or ended, a resume that throws, the lock, a
// recovery.json that does not parse, a run folder that went away, a run stopped while another
// resumes, and a look with nothing to change.
//
// A running record has this process's pid. An interrupted one has the pid of a process that ended.
// The stub resume records each id and gives the record this process's pid again, as a new worker.

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Problem } from "../src/errors.js";
import { recover } from "../src/recovery.js";
import { runPaths, updateRecord } from "../src/store.js";
import { at, deadPid, iso, kill, makeRun, MINUTE, notes, recovery, recoveryFile, resumedNote, statusOf, stopNote, stub, T0, tempHome } from "./helpers/recovery.js";

test("the first look resumes nothing, and keeps the running run in seen and not the interrupted one", async (t) => {
  const home = tempHome(t);
  const running = makeRun(home, "20261206-150000-aaaa");
  const interrupted = makeRun(home, "20261206-150000-bbbb", { pid: deadPid() });
  assert.equal(statusOf(home, interrupted), "interrupted");
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  assert.deepEqual(resumed, []);
  assert.deepEqual(recovery(home), { seen: [running], resumes: {} });
});

test("a run seen running and then interrupted resumes once, with the note (1 of 3) and its count and time", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  kill(home, id);
  await recover(home, at(T0 + MINUTE), resume);
  assert.deepEqual(resumed, [id]);
  assert.equal(notes(home, id).at(-1), resumedNote(1));
  assert.deepEqual(recovery(home).resumes[id], { count: 1, last: iso(T0 + MINUTE) });
  assert.equal(statusOf(home, id), "running");
});

test("a run that dies again resumes only once a minute passed since the last resume", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  kill(home, id);
  await recover(home, at(T0 + MINUTE), resume);
  assert.deepEqual(resumed, [id]);
  kill(home, id);
  await recover(home, at(T0 + MINUTE + 30_000), resume);
  assert.deepEqual(resumed, [id], "30 seconds after the last resume, no resume");
  assert.equal(recovery(home).resumes[id]!.count, 1);
  await recover(home, at(T0 + 2 * MINUTE), resume);
  assert.deepEqual(resumed, [id, id]);
  assert.equal(notes(home, id).at(-1), resumedNote(2));
  assert.deepEqual(recovery(home).resumes[id], { count: 2, last: iso(T0 + 2 * MINUTE) });
});

test("after three resumes, the next death gets the stop note once and no resume, and the run stays interrupted", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  for (let k = 1; k <= 3; k++) {
    kill(home, id);
    await recover(home, at(T0 + k * MINUTE), resume);
    assert.equal(resumed.length, k);
    assert.equal(notes(home, id).at(-1), resumedNote(k));
  }
  assert.deepEqual(recovery(home).seen, [id], "the run that took its third resume stays in seen");
  kill(home, id);
  for (let k = 4; k <= 6; k++) await recover(home, at(T0 + k * MINUTE), resume);
  assert.equal(resumed.length, 3);
  assert.deepEqual(notes(home, id), [resumedNote(1), resumedNote(2), resumedNote(3), stopNote(id)]);
  assert.equal(statusOf(home, id), "interrupted");
  assert.deepEqual(recovery(home), { seen: [], resumes: { [id]: { count: 3, last: iso(T0 + 3 * MINUTE) } } });
});

test("a seen run that became stopped and one that became done never resume, and leave seen and resumes", async (t) => {
  const home = tempHome(t);
  const stopped = makeRun(home, "20261206-150000-aaaa");
  const done = makeRun(home, "20261206-150000-bbbb");
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  kill(home, stopped);
  kill(home, done);
  await recover(home, at(T0 + MINUTE), resume);
  assert.deepEqual([...resumed].sort(), [stopped, done].sort());
  assert.deepEqual(Object.keys(recovery(home).resumes).sort(), [stopped, done].sort());
  const gone = deadPid();
  updateRecord(runPaths(home, stopped), (record) => Object.assign(record, { status: "stopped", pid: gone }));
  updateRecord(runPaths(home, done), (record) => Object.assign(record, { status: "done", pid: gone }));
  await recover(home, at(T0 + 2 * MINUTE), resume);
  await recover(home, at(T0 + 3 * MINUTE), resume);
  assert.equal(resumed.length, 2);
  assert.deepEqual(recovery(home), { seen: [], resumes: {} });
});

test("a resume that throws adds its note, and the next run still resumes", async (t) => {
  const home = tempHome(t);
  const first = makeRun(home, "20261206-150000-aaaa");
  const second = makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const resume = async (id: string) => {
    resumed.push(id);
    if (resumed.length === 1) throw new Problem("boom");
    updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
  };
  await recover(home, at(T0), resume);
  kill(home, first);
  kill(home, second);
  await recover(home, at(T0 + MINUTE), resume);
  assert.equal(resumed.length, 2);
  const [failed, ok] = resumed as [string, string];
  assert.deepEqual([failed, ok].sort(), [first, second].sort());
  assert.deepEqual(notes(home, failed), [resumedNote(1), "sous could not resume the run: boom"]);
  assert.deepEqual(notes(home, ok), [resumedNote(1)]);
  assert.equal(statusOf(home, ok), "running");
});

test("a look lets go of recovery.lock", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  await recover(home, at(T0), stub(home).resume);
  assert.equal(existsSync(recoveryFile(home)), true);
  assert.equal(existsSync(join(home.home, "recovery.lock")), false);
});

test("a recovery.json that does not parse makes the look throw a Problem that names it", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  const BAD = "{ not json";
  writeFileSync(recoveryFile(home), BAD);
  let parse = "";
  try {
    JSON.parse(BAD);
  } catch (error) {
    parse = (error as Error).message;
  }
  await assert.rejects(recover(home, at(T0), stub(home).resume), (error: unknown) => {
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
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  kill(home, removed);
  kill(home, other);
  await recover(home, at(T0 + MINUTE), resume);
  assert.deepEqual(Object.keys(recovery(home).resumes).sort(), [removed, other].sort());
  rmSync(runPaths(home, removed).dir, { recursive: true, force: true });
  kill(home, other);
  await recover(home, at(T0 + 2 * MINUTE), resume);
  assert.deepEqual(resumed.filter((id) => id === other).length, 2);
  assert.deepEqual(recovery(home), { seen: [other], resumes: { [other]: { count: 2, last: iso(T0 + 2 * MINUTE) } } });
});

test("a run stopped after recovery decided to resume it, and before its turn, is not resumed", async (t) => {
  // Two runs are on the look's list. The resume of the first stops the second, so the second turns
  // stopped between step 1, which put it on the list, and its turn in step 2.
  const home = tempHome(t);
  const a = makeRun(home, "20261206-150000-aaaa");
  const b = makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const resume = async (id: string) => {
    resumed.push(id);
    updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
    const other = id === a ? b : a;
    updateRecord(runPaths(home, other), (record) => (record.status = "stopped"));
  };
  await recover(home, at(T0), resume);
  kill(home, a);
  kill(home, b);
  await recover(home, at(T0 + MINUTE), resume);
  assert.equal(resumed.length, 1);
  const [first] = resumed as [string];
  const second = first === a ? b : a;
  assert.equal(statusOf(home, second), "stopped");
  assert.deepEqual(notes(home, second), []);
  assert.deepEqual(notes(home, first), [resumedNote(1)]);
});

test("a look with nothing to change leaves recovery.json as it was", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  const { resume } = stub(home);
  await recover(home, at(T0), resume);
  assert.deepEqual(recovery(home), { seen: [id], resumes: {} });
  const bytes = readFileSync(recoveryFile(home), "utf8");
  const before = statSync(recoveryFile(home));
  // A rewrite now would give the file a later mtime and a new inode.
  await new Promise((resolve) => setTimeout(resolve, 20));
  await recover(home, at(T0 + MINUTE), resume);
  await recover(home, at(T0 + 2 * MINUTE), resume);
  const after = statSync(recoveryFile(home));
  assert.equal(readFileSync(recoveryFile(home), "utf8"), bytes);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.equal(after.ino, before.ino);
});
