// tell, stop, resume, the hold of sous join and discard (design 6.8), on the fakes with a real
// worker process: a tell steers a running turn and is refused for a step that is not current, a
// stop during a turn and a resume go on in the same session with "Continue the task.", a hold cuts
// the entry's turn and its release lets the entry go on, and discard deletes a run that ended.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { holdEntry, releaseHold, resumeRun, stopRun, tellRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { discardRun, startRun } from "../src/runs.js";
import { readHold, readState } from "../src/store.js";
import { agent, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, steers, world, type World } from "./helpers/world.js";

const CONTINUE = "Continue, or call handoff when this step's work is done.";

/** One step whose first turn holds until it is cut, and whose "Continue the task." turn hands off. */
const ONE = plan("one", [agent("fix", "Fix the bug.")]);
const CUT_THEN_GO_ON = [
  { match: "Fix the bug\\.$", hold: "never-made", calls: [] },
  { match: "^Continue the task\\.$", calls: [handoff("Fixed the bug.")] },
];

/** Waits until the program of step `step` has its message: its session has an id. */
const delivered = (w: World, id: string, step: string) => w.until(`${step}'s program to have its message`, () => readState(w.run(id)).frames[""]?.sessions[step]?.id !== undefined);

test("tell steers a running turn, and is refused for a step that is not current", async (t) => {
  const w = world(t, [
    { match: "Implement the parser\\.$", calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue, or call handoff", calls: [handoff("Ready for review.")] },
    { match: "Review the change\\.$", calls: [handoff("Approved.")] },
  ]);
  const twoSteps = plan("two", [agent("implement", "Implement the parser.", { exits: [{ name: "review", to: "review" }] }), agent("review", "Review the change.")]);
  const { id } = startRun(w.home, twoSteps, { project: w.projectDir });
  await delivered(w, id, "implement");

  assert.throws(() => tellRun(w.home, id, { entry: "review", text: "Look at the tests." }), {
    message: `review is not at work or asking, so it reads no message. Run ${id} is running, with implement.1 at work.`,
  });
  assert.throws(() => tellRun(w.home, id, { entry: "implement.2", text: "Look at the tests." }), /^Error: implement\.2 is not at work or asking/);
  assert.equal(tellRun(w.home, id, { entry: "implement", text: "Use the new tokenizer." }), "Sent to implement.1.");

  assert.equal(await w.settled(id), "done");
  assert.deepEqual(steers(w, "read"), ["Use the new tokenizer."], "the running turn read the tell once");
  const slept = w.log().find((line) => line.sleep !== undefined);
  assert.equal(slept?.sleep, "input", "the tell ended the turn's sleep");
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Implement the parser.", CONTINUE, "Review the change."],
  );
  assert.ok(!w.turns().some((line) => line.prompt!.includes("Use the new tokenizer.")), "no later turn got the tell again");
  const tells = readEvents(w.run(id)).filter((event) => event.kind === "tell");
  assert.deepEqual(
    tells.map((event) => [event.entry, event.text]),
    [["implement.1", "Use the new tokenizer."]],
  );
  assert.throws(() => tellRun(w.home, id, { text: "One more thing." }), { message: `Run ${id} is done, so no step reads a message to it.` });
});

test("a stop during a turn, then a resume: the entry goes on in the same session with Continue the task", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id, pid } = startRun(w.home, ONE, { project: w.projectDir });
  await delivered(w, id, "fix");
  const session = readState(w.run(id)).frames[""]!.sessions.fix!.id;

  const stopped = await stopRun(w.home, id);
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.reason, "The worker got SIGTERM, from sous stop or by hand.");
  assert.ok(!alive(pid!), "the worker ended");
  assert.ok(!alive(-pid!), "the programs of the worker ended");
  assert.equal(readState(w.run(id)).frames[""]!.sessions.fix!.id, session, "the session stays");
  assert.equal((await stopRun(w.home, id)).status, "stopped", "a second stop leaves the run as it is");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Fixed the bug.");
  const turns = w.turns();
  assert.deepEqual(turns.map(promptOf), ["Fix the bug.", "Continue the task."]);
  assert.equal(turns[1]!.sessionId, session);
  assert.equal(turns[1]!.resume, true);
  const statuses = readEvents(w.run(id)).flatMap((event) => (event.kind === "status" ? [event.status] : []));
  assert.deepEqual(statuses, ["stopped", "done"]);
  await assert.rejects(resumeRun(w.home, id), { message: `Run ${id} is done, so there is nothing to resume.` });
});

test("a hold cuts the entry's turn, and once it is let go the entry goes on in its session with Continue the task", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id } = startRun(w.home, ONE, { project: w.projectDir });
  await delivered(w, id, "fix");
  const session = readState(w.run(id)).frames[""]!.sessions.fix!.id;

  await holdEntry(w.home, id, { entry: "fix", pid: process.pid });
  await w.until("the worker to give the hold", () => readHold(w.run(id))?.given === true);
  assert.deepEqual(readHold(w.run(id)), { entry: "fix.1", pid: process.pid, given: true });
  assert.equal(w.record(id).status, "running", "the worker waits for the hold");
  const cut = readState(w.run(id)).frames[""]!.current!;
  assert.deepEqual([cut.goOn, cut.running, cut.turn], [true, undefined, 1]);
  // The parent process of the test lives, so its hold would be one of another process.
  await assert.rejects(holdEntry(w.home, id, { entry: "fix.1", pid: process.ppid }), { message: `Process ${process.pid} holds the session of fix.1 already.` });
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(w.turns().map(promptOf), ["Fix the bug."], "no turn starts while the hold lasts");

  releaseHold(w.home, id, { entry: "fix.1" });
  assert.equal(readHold(w.run(id)), undefined);
  assert.equal(await w.settled(id), "done");
  const turns = w.turns();
  assert.deepEqual(turns.map(promptOf), ["Fix the bug.", "Continue the task."]);
  assert.equal(turns[1]!.sessionId, session);
  assert.equal(turns[1]!.resume, true);
  await assert.rejects(holdEntry(w.home, id, { entry: "fix", pid: process.pid }), { message: `Run ${id} is done, so its steps take no more turns.` });
});

test("discard deletes a run that does not run, with its worktree and its branch", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id, branch, folder } = startRun(w.home, ONE, { project: w.projectDir });
  assert.ok(branch && existsSync(folder));
  await delivered(w, id, "fix");
  await assert.rejects(discardRun(w.home, id), { message: `Run ${id} runs. Stop the run first with sous stop ${id}.` });

  await stopRun(w.home, id);
  assert.equal(await discardRun(w.home, id), `Run ${id} is gone, with its worktree and its branch ${branch}.`);
  assert.ok(!existsSync(w.run(id).dir));
  assert.ok(!existsSync(folder));
  assert.equal(git(w.projectDir, "branch", "--list", branch), "");
  await assert.rejects(discardRun(w.home, id), { message: `There is no run ${id}.` });
});
