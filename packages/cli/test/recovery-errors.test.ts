// Recovery when something goes wrong: a resume that removes its own run's folder and throws, a
// schedule-state.json and a recovery.json that both do not parse, a resume time in recovery.json
// that does not parse, and a recovery.json of the wrong shape.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Problem } from "../src/errors.js";
import { round, type RoundDeps } from "../src/schedules.js";
import { runPaths, updateRecord } from "../src/store.js";
import { at, iso, kill, makeRun, MINUTE, notes, recovery, recoveryFile, resumedNote, statusOf, stub, T0, tempHome } from "./helpers/recovery.js";

test("a resume that removes its run's folder and throws leaves the round going, and the next run still resumes", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const deps: RoundDeps = {
    start() {
      throw new Error("no schedule fires in this test");
    },
    async resume(id) {
      resumed.push(id);
      if (resumed.length === 1) {
        // The note of this throw has no thread to go in.
        rmSync(runPaths(home, id).dir, { recursive: true, force: true });
        throw new Problem("boom");
      }
      updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
    },
  };
  await round(home, at(T0), deps);
  kill(home, "20261206-150000-aaaa");
  kill(home, "20261206-150000-bbbb");
  assert.deepEqual(await round(home, at(T0 + MINUTE), deps), []);
  assert.equal(resumed.length, 2);
  const [, second] = resumed as [string, string];
  assert.deepEqual(notes(home, second), [resumedNote(1)]);
  assert.equal(statusOf(home, second), "running");
});

test("when schedule-state.json and recovery.json both do not parse, the round throws the schedule-state.json Problem", async (t) => {
  const home = tempHome(t);
  mkdirSync(home.home, { recursive: true });
  const schedules = join(home.home, "schedule-state.json");
  writeFileSync(schedules, "{ not json");
  writeFileSync(recoveryFile(home), "{ not json");
  const { deps } = stub(home);
  await assert.rejects(round(home, at(T0), deps), (error: unknown) => {
    assert.ok(error instanceof Problem, String(error));
    assert.ok(error.message.startsWith(`${schedules} cannot be read: `), error.message);
    return true;
  });
});

test("a resume time in recovery.json that does not parse counts as due, so the run resumes", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  kill(home, id);
  mkdirSync(home.home, { recursive: true });
  writeFileSync(recoveryFile(home), JSON.stringify({ seen: [id], resumes: { [id]: { count: 1, last: "not a time" } } }));
  const { resumed, deps } = stub(home);
  await round(home, at(T0), deps);
  assert.deepEqual(resumed, [id]);
  assert.deepEqual(notes(home, id), [resumedNote(2)]);
  assert.deepEqual(recovery(home), { seen: [id], resumes: { [id]: { count: 2, last: iso(T0) } } });
});

test("a recovery.json of the wrong shape makes the round throw a Problem that names it, and stays as it was", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  mkdirSync(home.home, { recursive: true });
  const wrong = JSON.stringify({ seen: 3 });
  writeFileSync(recoveryFile(home), wrong);
  const { deps } = stub(home);
  await assert.rejects(round(home, at(T0), deps), (error: unknown) => {
    assert.ok(error instanceof Problem, String(error));
    assert.equal(error.message, `${recoveryFile(home)} cannot be read: it must be an object with a seen list of run ids and a resumes map of count and last.`);
    return true;
  });
  assert.equal(readFileSync(recoveryFile(home), "utf8"), wrong);
});
