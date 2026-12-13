// Recovery when something goes wrong, carried from sous 0.2.0's packages/cli/test: a resume that removes its own
// run's folder and throws, a resume time in recovery.json that does not parse, and a recovery.json
// of the wrong shape.

import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { Problem } from "../src/errors.js";
import { recover } from "../src/recovery.js";
import { runPaths, updateRecord } from "../src/store.js";
import { at, iso, kill, makeRun, MINUTE, notes, recovery, recoveryFile, resumedNote, statusOf, stub, T0, tempHome } from "./helpers/recovery.js";

test("a resume that removes its run's folder and throws leaves the look going, and the next run still resumes", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  makeRun(home, "20261206-150000-bbbb");
  const resumed: string[] = [];
  const resume = async (id: string) => {
    resumed.push(id);
    if (resumed.length === 1) {
      // The note of this throw has no events to go in.
      rmSync(runPaths(home, id).dir, { recursive: true, force: true });
      throw new Problem("boom");
    }
    updateRecord(runPaths(home, id), (record) => (record.pid = process.pid));
  };
  await recover(home, at(T0), resume);
  kill(home, "20261206-150000-aaaa");
  kill(home, "20261206-150000-bbbb");
  await recover(home, at(T0 + MINUTE), resume);
  assert.equal(resumed.length, 2);
  const [, second] = resumed as [string, string];
  assert.deepEqual(notes(home, second), [resumedNote(1)]);
  assert.equal(statusOf(home, second), "running");
});

test("a resume time in recovery.json that does not parse counts as due, so the run resumes", async (t) => {
  const home = tempHome(t);
  const id = makeRun(home, "20261206-150000-aaaa");
  kill(home, id);
  writeFileSync(recoveryFile(home), JSON.stringify({ seen: [id], resumes: { [id]: { count: 1, last: "not a time" } } }));
  const { resumed, resume } = stub(home);
  await recover(home, at(T0), resume);
  assert.deepEqual(resumed, [id]);
  assert.deepEqual(notes(home, id), [resumedNote(2)]);
  assert.deepEqual(recovery(home), { seen: [id], resumes: { [id]: { count: 2, last: iso(T0) } } });
});

test("a recovery.json of the wrong shape makes the look throw a Problem that names it, and stays as it was", async (t) => {
  const home = tempHome(t);
  makeRun(home, "20261206-150000-aaaa");
  const wrong = JSON.stringify({ seen: 3 });
  writeFileSync(recoveryFile(home), wrong);
  await assert.rejects(recover(home, at(T0), stub(home).resume), (error: unknown) => {
    assert.ok(error instanceof Problem, String(error));
    assert.equal(error.message, `${recoveryFile(home)} cannot be read: it must be an object with a seen list of run ids and a resumes map of count and last.`);
    return true;
  });
  assert.equal(readFileSync(recoveryFile(home), "utf8"), wrong);
});
