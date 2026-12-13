// The cost of an entry, on the fakes with a real worker process (design 6.10 and decision 59).
// Claude Code reports its session's cost so far, across resumes, so a turn's own cost is that
// figure less the last one the session reported, and a figure of 0 counts nothing. The fake claude
// reports as Claude Code does: each result costs 0.0012, and its total_cost_usd is the session's
// total so far, kept in claude-costs/<id>. A usage limit before any answer reports 0.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun, stopRun, tellRun } from "../src/control.js";
import { readEntry } from "../src/entries.js";
import { alive } from "../src/lock.js";
import { startRun } from "../src/dispatch.js";
import { shownStatus } from "../src/runs.js";
import { readState } from "../src/store.js";
import { CONTINUE, CONTINUE_TASK } from "../src/words.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, handoff, promptOf, withEnv, world, type World } from "./helpers/world.js";

/** What one result of the fake claude costs. */
const COST = 0.0012;

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** Checks that a cost is the expected one, but for the rounding of adding and subtracting. */
function near(actual: number | undefined, expected: number, what: string): void {
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-9, `${what}: ${actual} is not ${expected}`);
}

/** The cost an entry's entry.json saved. */
const costOf = (w: World, id: string, entry: string): number | undefined => readEntry(w.run(id), entry)?.usage?.costUsd;

/** A writer and a reviewer that sends the draft back once, each step in a session of its own. */
const loop = (options: { fresh?: boolean } = {}) =>
  plan("loop", [agent("write", "Write it.", { exits: [exit("review")], ...options }), agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] })]);

test("an entry whose session goes on from an earlier entry saves only its own turn's cost", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", times: 1, calls: [handoff("Shorter, please.", "again")] },
    { match: "Review it", calls: [handoff("Shipped.", "ship")] },
  ]);
  const { id } = startRun(w.home, loop(), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.equal(readEntry(w.run(id), "write.2")!.session, readEntry(w.run(id), "write.1")!.session, "write.2 goes on in write.1's session");
  // write.2 and review.2 each report their session's total, 0.0024, of which 0.0012 is theirs.
  for (const entry of ["write.1", "review.1", "write.2", "review.2"]) near(costOf(w, id, entry), COST, entry);
});

test("an entry of several turns saves the sum of its turns' own costs, and its tokens as they were", async (t) => {
  const w = world(t, [
    { match: "^Continue, or call handoff", times: 1, calls: [] },
    { match: "^Continue, or call handoff", calls: [handoff("Done.")] },
    { match: "Do the work", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const file = readEntry(w.run(id), "work.1")!;
  assert.equal(file.turns, 3);
  // The three turns report 0.0012, 0.0024 and 0.0036. Each one's own cost is 0.0012.
  near(file.usage?.costUsd, 3 * COST, "work.1");
  assert.deepEqual([file.usage?.input, file.usage?.output, file.usage?.total], [360, 90, 450]);
});

test("after a worker is killed, the new worker counts the next turn's cost from the last figure in the run's state", async (t) => {
  const w = world(t, [
    { match: "^Continue the task\\.$", calls: [handoff("Done.")] },
    { match: "Do the work", calls: [] },
  ]);
  // The kill comes as the second turn starts, after the first turn ended and before the program has the second's message.
  const { id, pid } = withEnv({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: '"turn": 2' }, () => startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir }));
  await w.until("the worker to be killed", () => !alive(pid!), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  near(readState(w.run(id)).frames[""]!.sessions.work?.cost, COST, "the session's last figure in state.json");
  near(costOf(w, id, "work.1"), COST, "work.1 after its first turn");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  // The new program resumes the session and reports 0.0024, of which 0.0012 is the new turn's.
  assert.equal(readEntry(w.run(id), "work.1")!.turns, 2);
  near(costOf(w, id, "work.1"), 2 * COST, "work.1");
});

test("a figure lower than the session's last one counts in full", async (t) => {
  const w = world(t, [
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
    { match: "^Continue, or call handoff", calls: [ask("Which database should I use?")] },
    { match: "Build the store", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(readEntry(w.run(id), "build.1")!.turns, 2);

  // The two turns reported 0.0012 and 0.0024. The program now forgets the session's cost, as when
  // it counts from zero again, so its next figure, 0.0012, is lower than 0.0024 and is all the turn's.
  rmSync(join(w.dir, "claude-costs", w.turns()[0]!.sessionId!));
  assert.equal(tellRun(w.home, id, { text: "Use SQLite." }), "Sent to build.1.");
  assert.equal(await w.settled(id), "done");
  assert.equal(readEntry(w.run(id), "build.1")!.turns, 3);
  near(costOf(w, id, "build.1"), 3 * COST, "build.1");
});

test("a figure of 0 counts nothing, and the next turn counts from the figure before it", async (t) => {
  // The reset is an hour ahead, so the run waits for it until sous stop, and a resume goes on.
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const w = world(t, [
    { match: "^Continue the task\\.$", calls: [handoff("Done.")] },
    // A usage limit before any answer: the result reports 0, as Claude Code's does.
    { match: "^Continue, or call handoff", limit: { resetsAt, first: true }, times: 1, calls: [] },
    { match: "Do the work", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  await w.until("the run to show the limit", () => w.record(id).limit !== undefined, 15_000);
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  near(readState(w.run(id)).frames[""]!.sessions.work?.cost, COST, "the session's last figure in state.json after the 0");
  near(costOf(w, id, "work.1"), COST, "work.1 after the 0");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  const turns = w.turns();
  assert.deepEqual(turns.map(promptOf), ["Do the work.", CONTINUE, CONTINUE_TASK]);
  assert.ok(turns.every((line) => line.sessionId === turns[0]!.sessionId), "the three turns are in one session");
  // The turns report 0.0012, then 0, then 0.0024 in the new program that resumes the session.
  // The 0 counts nothing, and 0.0024 counts from 0.0012.
  assert.equal(readEntry(w.run(id), "work.1")!.turns, 2);
  near(costOf(w, id, "work.1"), 2 * COST, "work.1");
  near(readState(w.run(id)).frames[""]!.sessions.work?.cost, 2 * COST, "the session's last figure in state.json");
});

test("a fresh step's new session counts its first figure in full, and its later ones from it", async (t) => {
  const w = world(t, [
    { match: "Write it", times: 1, calls: [handoff("A draft.")] },
    { match: "Write it", calls: [] },
    { match: "^Continue, or call handoff", calls: [handoff("A shorter draft.")] },
    { match: "Review it", times: 1, calls: [handoff("Shorter, please.", "again")] },
    { match: "Review it", calls: [handoff("Shipped.", "ship")] },
  ]);
  const { id } = startRun(w.home, loop({ fresh: true }), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.notEqual(readEntry(w.run(id), "write.2")!.session, readEntry(w.run(id), "write.1")!.session, "write.2 has a session of its own");
  near(costOf(w, id, "write.1"), COST, "write.1");
  // write.2's session reports 0.0012, as write.1's last did, then 0.0024. Both count 0.0012.
  assert.equal(readEntry(w.run(id), "write.2")!.turns, 2);
  near(costOf(w, id, "write.2"), 2 * COST, "write.2");
});
