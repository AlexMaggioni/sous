// A worker killed with SIGKILL, on the fakes with a real worker process (design 6.8 and 17.3): before
// the program has the step's message, after it has it, between the two (the program has it and the
// state does not say so yet), and after the handoff went through. Each time the run shows
// interrupted, and a resume ends it done with no message lost or repeated. A worker killed at each
// save between a resume and the new turn leaves the cut entry to go on with "Continue the task."

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, statSync } from "node:fs";
import { test } from "node:test";
import { resumeRun, stopRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { shownStatus, startRun } from "../src/runs.js";
import { readState, type RunPaths } from "../src/store.js";
import { agent, plan } from "./helpers/plan.js";
import { handoff, promptOf, world, type FakeLine, type FakeRule, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** The three steps each kill test runs: implement hands off to review, which hands off to wrap. */
const THREE = plan("three", [agent("implement", "Implement the parser.", { exits: [{ name: "review", to: "review" }] }), agent("review", "Review the change.", { exits: [{ name: "wrap", to: "wrap" }] }), agent("wrap", "Wrap up.")]);

const IMPLEMENT: FakeRule = { match: "Implement the parser\\.$", calls: [handoff("Ready for review.")] };
const WRAP: FakeRule = { match: "Wrap up\\.$", calls: [handoff("Wrapped.")] };

/** Runs `start` with these variables set in this process's environment, so the worker it starts gets them. */
function withEnv<T>(vars: Record<string, string>, start: () => T): T {
  const before = Object.fromEntries(Object.keys(vars).map((name) => [name, process.env[name]]));
  Object.assign(process.env, vars);
  try {
    return start();
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** The variables that make the worker kill itself after the first save of state.json that matches `match`. */
const killAt = (match: string): Record<string, string> => ({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_MATCH: match });

/** Waits until the worker the record named has ended, and checks that the run shows interrupted. */
async function killed(w: World, id: string, worker: number): Promise<void> {
  await w.until("the worker to be killed", () => !alive(worker), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
}

/** The turns whose step prompt is `prompt`. */
const turnsOf = (w: World, prompt: string): FakeLine[] => w.turns().filter((line) => promptOf(line) === prompt);

/** The turns of `lines` with a handoff that went through. */
const handedIn = (lines: FakeLine[]): FakeLine[] => lines.filter((line) => line.calls?.some((call) => call.tool === "handoff" && call.reply?.text !== undefined && call.reply.isError !== true));

/** Checks what every kill test ends with: wrap got review's message once, and each step handed off once. */
function endedOnce(w: World, id: string): void {
  assert.equal(w.record(id).result, "Wrapped.");
  const wraps = turnsOf(w, "Wrap up.");
  assert.equal(wraps.length, 1);
  assert.equal(wraps[0]!.prompt!.split("Approved.").length - 1, 1, "wrap's note holds review's message once");
  const handoffs = readEvents(w.run(id)).filter((event) => event.kind === "handoff");
  assert.deepEqual(
    handoffs.map((event) => [event.entry, event.message]),
    [
      ["implement.1", "Ready for review."],
      ["review.1", "Approved."],
      ["wrap.1", "Wrapped."],
    ],
  );
  const entered = readEvents(w.run(id)).filter((event) => event.kind === "entered");
  assert.deepEqual(
    entered.map((event) => event.entry),
    ["implement.1", "review.1", "wrap.1"],
  );
}

test("a worker killed before the program has the step's message: after a resume the program gets it once", async (t) => {
  const w = world(t, [IMPLEMENT, { match: "Review the change\\.$", calls: [handoff("Approved.")] }, WRAP]);
  const { id, pid } = withEnv(killAt('"path": "review\\.1"[\\s\\S]*"running": true'), () => startRun(w.home, THREE, { project: w.projectDir }));
  await killed(w, id, pid!);
  const state = readState(w.run(id));
  assert.equal(state.frames[""]!.current!.running, true);
  assert.equal(state.frames[""]!.sessions.review?.id, undefined);
  assert.equal(turnsOf(w, "Review the change.").length, 0, "the program never started");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  const reviews = turnsOf(w, "Review the change.");
  assert.equal(reviews.length, 1);
  assert.match(reviews[0]!.prompt!, /Ready for review\./);
  endedOnce(w, id);
});

test("a worker killed after the program has the step's message: after a resume the entry goes on in its session with Continue the task", async (t) => {
  const w = world(t, [
    IMPLEMENT,
    { match: "^Continue the task\\.$", calls: [handoff("Approved.")] },
    { match: "Review the change\\.$", hold: "never-made", calls: [] },
    WRAP,
  ]);
  const { id, pid } = withEnv(killAt('"review": \\{[^}]*"id": "'), () => startRun(w.home, THREE, { project: w.projectDir }));
  await killed(w, id, pid!);
  const session = readState(w.run(id)).frames[""]!.sessions.review!.id;
  assert.ok(session);

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(turnsOf(w, "Review the change.").length, 1, "the step's message reached the program once");
  const goOn = turnsOf(w, "Continue the task.");
  assert.equal(goOn.length, 1);
  assert.equal(goOn[0]!.sessionId, session);
  assert.equal(goOn[0]!.resume, true);
  endedOnce(w, id);
});

/** True when process `pid` has held the run's lock for a second: it is stuck inside a change. */
function stuck(run: RunPaths, pid: number): boolean {
  try {
    // The lock starts with its process id.
    return Number.parseInt(readFileSync(run.lock, "utf8"), 10) === pid && Date.now() - statSync(run.lock).mtimeMs > 1000;
  } catch {
    return false;
  }
}

test("a worker killed while it saves that the program has the step's message: after a resume a new session gets it, and the step hands off once", async (t) => {
  // The wait before the turn's init leaves time to block the save that comes once the program has the message.
  const w = world(t, [IMPLEMENT, { match: "Review the change\\.$", initDelayMs: 2000, calls: [handoff("Approved.")] }, WRAP]);
  const { id, pid } = startRun(w.home, THREE, { project: w.projectDir });
  const run = w.run(id);
  await w.until("review's turn to start", () => readState(run).frames[""]?.current?.path === "review.1" && readState(run).frames[""]?.current?.running === true);
  // The worker writes state.json through this file and then renames it. A named pipe blocks the
  // write until a reader opens it, so the worker stops inside the save, holding the run's lock.
  const pipe = `${run.state}.${pid}.tmp`;
  execFileSync("mkfifo", [pipe]);
  t.after(() => rmSync(pipe, { force: true }));
  await w.until("the worker to be stuck in a save", () => stuck(run, pid!), 15_000);
  process.kill(pid!, "SIGKILL");
  await killed(w, id, pid!);
  rmSync(pipe);
  assert.equal(readState(run).frames[""]!.sessions.review?.id, undefined, "no saved session holds the message");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  // The killed turn's handoff found no worker. The turn whose handoff went through had the message in its note.
  const handed = handedIn(turnsOf(w, "Review the change."));
  assert.equal(handed.length, 1);
  assert.match(handed[0]!.prompt!, /Ready for review\./);
  endedOnce(w, id);
});

test("a worker killed after the handoff went through: after a resume the run takes the exit, and the next step gets the message once", async (t) => {
  const w = world(t, [IMPLEMENT, { match: "Review the change\\.$", calls: [handoff("Approved.")], sleep: { ms: 60_000 } }, WRAP]);
  const { id, pid } = withEnv(killAt('"path": "review\\.1"[\\s\\S]*"handed": \\{'), () => startRun(w.home, THREE, { project: w.projectDir }));
  await killed(w, id, pid!);
  // The kill came between the save of the state and the append of its events: the outbox holds the handoff.
  assert.ok(!readEvents(w.run(id)).some((event) => event.kind === "handoff" && event.entry === "review.1"));
  assert.ok(readState(w.run(id)).outbox?.some((event) => event.kind === "handoff"));

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  // A fake logs its turn when the turn ends, and the killed turn never ended. A turn of review after the resume would be logged.
  assert.equal(turnsOf(w, "Continue the task.").length, 0, "review's entry did not go on after its handoff");
  assert.equal(turnsOf(w, "Review the change.").length, 0, "review took no new turn");
  endedOnce(w, id);
});

test("a worker killed at any save between a resume and the new turn leaves the cut entry to go on with Continue the task", async (t) => {
  for (let save = 1; ; save++) {
    assert.ok(save <= 6, "the worker counts the new turn within six saves of state.json");
    const w = world(t, [
      { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
      { match: "^Continue the task\\.$", calls: [handoff("Fixed the bug.")] },
    ]);
    const { id } = startRun(w.home, plan("one", [agent("fix", "Fix the bug.")]), { project: w.projectDir });
    const run = w.run(id);
    await w.until("the program to have the message", () => readState(run).frames[""]?.sessions.fix?.id !== undefined);
    assert.equal((await stopRun(w.home, id)).status, "stopped");
    const cut = readState(run).frames[""]!.current!;
    assert.deepEqual([cut.goOn, cut.running, cut.turn], [true, undefined, 1], "the stop cut the entry's first turn");

    const { pid } = await withEnv({ NODE_OPTIONS: `--import ${KILLER}`, SOUS_TEST_KILL_AFTER_SAVE: String(save) }, () => resumeRun(w.home, id));
    await killed(w, id, pid!);
    const left = readState(run).frames[""]!.current!;
    t.diagnostic(`killed after save ${save}: ${JSON.stringify({ goOn: left.goOn, running: left.running, turn: left.turn })}`);
    // A seat that runs has its new turn counted, and one that does not goes on.
    if (left.running) assert.equal(left.turn, 2, `after save ${save}: ${JSON.stringify(left)}`);
    else assert.equal(left.goOn, true, `after save ${save}: ${JSON.stringify(left)}`);

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", `killed after save ${save}`);
    assert.equal(w.record(id).result, "Fixed the bug.");
    assert.deepEqual(
      w.turns().map(promptOf),
      ["Fix the bug.", "Continue the task."],
      `killed after save ${save}`,
    );
    // The kills before this one covered each save from the resume to the counted turn.
    if (left.turn > 1) break;
  }
});
