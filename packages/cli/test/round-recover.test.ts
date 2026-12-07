// Recovery end to end, through sous _round --at with the real resume that main.ts gives the round:
// a worker killed mid-turn resumes in the next round a minute on, with its note and the turn that
// continues the task. After three resumes the round stops trying, adds its note once, and a
// sous resume by hand still works. A run that sous stop stopped never resumes by itself.
//
// Each turn holds on a file never made, so a worker lives until the test kills it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { shownStatus } from "../src/show.js";
import { listRuns, readMessages, readRecord } from "../src/store.js";
import { MINUTE, notes, recovery, resumedNote, stopNote, T0 } from "./helpers/recovery.js";
import { roundAt } from "./helpers/schedules.js";
import { alive, recordOf, runOf, start, world, type World } from "./helpers/world.js";

const CONTINUE_TASK = "Continue the task.";

const HELD = [
  { match: "^Port the parser\\.$", hold: "never-made", calls: [], answer: "Working." },
  { match: "^Continue the task\\.$", hold: "never-made", calls: [], answer: "Working." },
];

const home = (w: World) => homePaths(w.home);

/**
 * A world on the held rules, and the set of workers the test killed. When the test ends, it kills
 * the group of each killed worker, which holds the fakes it left, and each run's current worker.
 */
function heldWorld(t: { after(fn: () => void): void }): { w: World; killed: Set<number> } {
  const w = world(t, HELD);
  const killed = new Set<number>();
  t.after(() => {
    const current = listRuns(home(w)).flatMap((id) => readRecord(runOf(w, id))?.pid ?? []);
    // A killed worker's own pid may belong to another process by now, so only its group gets the signal.
    const targets = [...[...killed].map((pid) => -pid), ...current.flatMap((pid) => [-pid, pid])];
    for (const target of targets) {
      try {
        process.kill(target, "SIGKILL");
      } catch {
        // The process or its group has ended already.
      }
    }
  });
  return { w, killed };
}

/** Starts the held run, waits until its program read the brief, and gives the run's id. */
async function startHeld(w: World): Promise<string> {
  const id = await start(w, "Port the parser.");
  await w.until("the turn to start", () => w.turns().length === 1);
  await w.until("the program to read the brief", () => readMessages(runOf(w, id))[0]?.read === true);
  return id;
}

/** Kills the run's worker with SIGKILL, waits until it is gone, and gives its pid. */
async function killWorker(w: World, killed: Set<number>, id: string): Promise<number> {
  const pid = recordOf(w, id).pid!;
  killed.add(pid);
  process.kill(pid, "SIGKILL");
  await w.until("the worker to end", () => !alive(pid), 10_000);
  assert.equal(shownStatus(recordOf(w, id)), "interrupted");
  return pid;
}

/** Checks that the run has a new live worker, other than `old`, that continues the task in turn number `turn`. */
async function resumedTo(w: World, id: string, old: number, turn: number): Promise<void> {
  const pid = recordOf(w, id).pid;
  assert.ok(pid !== undefined && pid !== old, `run ${id} has a new worker`);
  assert.ok(alive(pid), "the new worker lives");
  assert.equal(shownStatus(recordOf(w, id)), "running");
  await w.until(`turn ${turn} to start`, () => w.turns().length === turn);
  assert.equal(w.turns()[turn - 1]!.prompt, CONTINUE_TASK);
}

test("a worker killed mid-turn resumes in the round a minute on, with its note and the turn that continues the task", async (t) => {
  const { w, killed } = heldWorld(t);
  const id = await startHeld(w);
  assert.deepEqual(await roundAt(w, T0), []);
  const old = await killWorker(w, killed, id);

  assert.deepEqual(await roundAt(w, T0 + MINUTE), [], "sous _round prints only the runs it fired");
  await resumedTo(w, id, old, 2);
  assert.equal(notes(home(w), id).at(-1), resumedNote(1));
  assert.deepEqual(recovery(home(w)).resumes[id], { count: 1, last: new Date(T0 + MINUTE).toISOString() });
});

test("after three resumes the round stops trying, notes it once, and sous resume by hand still works", async (t) => {
  const { w, killed } = heldWorld(t);
  const id = await startHeld(w);
  await roundAt(w, T0);
  for (const count of [1, 2, 3]) {
    const old = await killWorker(w, killed, id);
    await roundAt(w, T0 + count * MINUTE);
    await resumedTo(w, id, old, count + 1);
    assert.equal(notes(home(w), id).at(-1), resumedNote(count));
  }

  const last = await killWorker(w, killed, id);
  await roundAt(w, T0 + 4 * MINUTE);
  assert.equal(recordOf(w, id).pid, last, "no new worker");
  assert.equal(shownStatus(recordOf(w, id)), "interrupted");
  assert.equal(notes(home(w), id).filter((note) => note === stopNote(id)).length, 1);
  assert.equal(notes(home(w), id).at(-1), stopNote(id));
  const before = notes(home(w), id);
  await roundAt(w, T0 + 5 * MINUTE);
  assert.deepEqual(notes(home(w), id), before, "a later round adds no note");
  assert.equal(recordOf(w, id).pid, last);
  assert.equal(w.turns().length, 4, "no turn after the third resume's");

  const resumed = await w.sous("resume", id);
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr);
  await resumedTo(w, id, last, 5);
  assert.equal(recovery(home(w)).resumes[id]?.count, 3, "a resume by hand leaves the count");
  await roundAt(w, T0 + 6 * MINUTE);
  assert.ok(recovery(home(w)).seen.includes(id), "the run resumed by hand is back in seen");
  assert.equal(recovery(home(w)).resumes[id]?.count, 3);
});

test("a run that sous stop stopped after its worker died never resumes by itself", async (t) => {
  const { w, killed } = heldWorld(t);
  const id = await startHeld(w);
  await roundAt(w, T0);
  assert.deepEqual(recovery(home(w)).seen, [id], "the round saw the run running");
  await killWorker(w, killed, id);
  const stopped = await w.sous("stop", id);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);

  await roundAt(w, T0 + MINUTE);
  await roundAt(w, T0 + 2 * MINUTE);
  assert.equal(shownStatus(recordOf(w, id)), "stopped");
  assert.deepEqual(
    notes(home(w), id).filter((note) => note.includes("resumed")),
    [],
  );
  assert.equal(w.turns().length, 1, "no turn after the stop");
  assert.deepEqual(recovery(home(w)), { seen: [], resumes: {} });
});
