// A sous stop that lands after recovery read the record again, while the round's note waits for the
// run's lock, wins: the round's resume leaves the stopped run as it is, and the thread says why.
//
// A process of its own holds the run's lock. The test waits until the round waits for it, writes
// the record as sous stop does on a run whose worker ended, and then lets go of the lock.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { shownStatus } from "../src/show.js";
import { listRuns, readMessages, readRecord } from "../src/store.js";
import { MINUTE, notes, resumedNote, T0 } from "./helpers/recovery.js";
import { roundAt } from "./helpers/schedules.js";
import { alive, holdLock, recordOf, runOf, start, world } from "./helpers/world.js";

const HELD = [
  { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
  { match: "^Continue the task\\.$", hold: "never-made", calls: [], answer: "Working." },
];

test("a sous stop while the round's note waits for the run's lock wins over the round's resume", async (t) => {
  const w = world(t, HELD);
  const killed: number[] = [];
  t.after(() => {
    const current = listRuns(homePaths(w.home)).flatMap((id) => readRecord(runOf(w, id))?.pid ?? []);
    // A killed worker's own pid may belong to another process by now, so only its group gets the signal.
    for (const target of [...killed.map((pid) => -pid), ...current.flatMap((pid) => [-pid, pid])]) {
      try {
        process.kill(target, "SIGKILL");
      } catch {
        // The process or its group has ended already.
      }
    }
  });
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  await roundAt(w, T0);
  const old = recordOf(w, id).pid!;
  killed.push(old);
  process.kill(old, "SIGKILL");
  await w.until("the worker to end", () => !alive(old), 10_000);
  assert.equal(shownStatus(recordOf(w, id)), "interrupted");

  const letGo = await holdLock(t, w, id);
  const round = w.sous("_round", "--at", new Date(T0 + MINUTE).toISOString());
  const waiters = () => readdirSync(runOf(w, id).dir).filter((name) => /^lock\.\d+\.tmp$/.test(name)).length;
  await w.until("the round's note to wait for the run's lock", () => waiters() === 1, 8_000);
  // What sous stop writes on a run whose worker ended, under the lock the holder stands in for.
  const record = JSON.parse(readFileSync(runOf(w, id).record, "utf8")) as Record<string, unknown>;
  Object.assign(record, { status: "stopped", endedAt: new Date().toISOString(), reason: "Stopped after its worker had ended." });
  writeFileSync(runOf(w, id).record, JSON.stringify(record, null, 2));
  assert.equal(shownStatus(recordOf(w, id)), "stopped");
  letGo();
  const ended = await round;
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);

  const after = recordOf(w, id);
  assert.equal(shownStatus(after), "stopped", "the person's stop wins");
  assert.equal(after.pid, old, "no new worker");
  assert.deepEqual(notes(homePaths(w.home), id).slice(-2), [resumedNote(1), `sous could not resume the run: Run ${id} was stopped meanwhile, so sous left it as it is.`]);
  assert.equal(w.turns().length, 1, "no turn after the stop");
});
