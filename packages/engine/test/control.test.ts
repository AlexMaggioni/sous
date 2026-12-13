// tell, stop, resume, the hold of sous join and discard (design 6.8), on the fakes with a real
// worker process: a tell steers a running turn and is refused for a step that is not current, a
// stop during a turn and a resume go on in the same session with "Continue the task.", a hold cuts
// the entry's turn and its release lets the entry go on, a hold of the overseer waits for its turn
// to end, two resumes at once start one worker,
// tells kept while the run is stopped go one at a time, and discard deletes a run that ended.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { holdEntry, releaseHold, resumeRun, stopRun, tellRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { startRun } from "../src/dispatch.js";
import { discardRun, shownStatus } from "../src/runs.js";
import { readHold, readState } from "../src/store.js";
import { agent, plan } from "./helpers/plan.js";
import { ask, git, handoff, promptOf, steers, world, type World } from "./helpers/world.js";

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
  assert.deepEqual(statuses, ["stopped", "running", "done"], "the resume wrote that the run runs again");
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

test("holdEntry answers once the worker gave the hold, so sous join opens a session no program has open", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id } = startRun(w.home, ONE, { project: w.projectDir });
  await delivered(w, id, "fix");

  assert.deepEqual(await holdEntry(w.home, id, { entry: "fix", pid: process.pid }), { given: true });
  assert.deepEqual(readHold(w.run(id)), { entry: "fix.1", pid: process.pid, given: true });
  assert.deepEqual(readState(w.run(id)).frames[""]!.current!.running, undefined, "the turn was cut before the answer");

  releaseHold(w.home, id, { entry: "fix.1" });
  assert.equal(await w.settled(id), "done");
});

test("a hold the worker has not given within the call's time answers given false and stays marked, and a later call of the same process answers given true", { timeout: 60_000 }, async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id, pid: started } = startRun(w.home, ONE, { project: w.projectDir });
  const pid = started!;
  await delivered(w, id, "fix");

  // A stopped worker gives no hold, so each call's 200 ms pass first. Node's fetch gives up on an
  // answer after 300 s, so the API's hold call must answer before the worker gives the hold.
  process.kill(pid, "SIGSTOP");
  t.after(() => void (alive(pid) && process.kill(pid, "SIGCONT")));
  assert.deepEqual(await holdEntry(w.home, id, { entry: "fix", pid: process.pid }, 200), { given: false });
  assert.deepEqual(readHold(w.run(id)), { entry: "fix.1", pid: process.pid }, "the hold stays marked");
  assert.deepEqual(await holdEntry(w.home, id, { entry: "fix.1", pid: process.pid }, 200), { given: false });
  assert.deepEqual(readHold(w.run(id)), { entry: "fix.1", pid: process.pid }, "asking again keeps the hold as it was");

  process.kill(pid, "SIGCONT");
  await w.until("the worker to give the hold", () => readHold(w.run(id))?.given === true);
  assert.deepEqual(await holdEntry(w.home, id, { entry: "fix", pid: process.pid }, 200), { given: true });
  assert.deepEqual(readHold(w.run(id)), { entry: "fix.1", pid: process.pid, given: true }, "asking again after the worker gave it keeps it given");
  assert.deepEqual(readState(w.run(id)).frames[""]!.current!.running, undefined, "the turn was cut");

  releaseHold(w.home, id, { entry: "fix.1" });
  assert.equal(await w.settled(id), "done");
});

test("a hold let go while holdEntry waits for the worker ends the wait with a refusal", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id } = startRun(w.home, ONE, { project: w.projectDir });
  await delivered(w, id, "fix");

  const held = holdEntry(w.home, id, { entry: "fix", pid: process.pid });
  releaseHold(w.home, id, { entry: "fix.1" });
  await assert.rejects(held, { message: "The hold of fix.1 was let go before the worker gave it." });
  assert.equal(readHold(w.run(id)), undefined);
  // The worker may not have seen the hold, so the turn may still be at work.
  await stopRun(w.home, id);
});

test("a hold of the overseer's session while its turn runs is given only once the worker cut that turn, and the overseer then goes on in its session with Continue the task", async (t) => {
  const w = world(t, [
    // The overseer's handoff sends the answer before its turn ends. The build's next turn waits
    // until the overseer's turn has ended, so the end of the run does not cut it.
    { match: "^The overseer answered", hold: "overseer-ended", calls: [handoff("Built on SQLite.")] },
    { match: "asks this question", calls: [] },
    { match: "^Continue, or call handoff", calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue the task\\.$", mark: "overseer-ended", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const overseer = { harness: "claude" as const, avatar: { shape: "circle" as const, color: "sage" as const } };
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer });
  await w.until("the overseer's second turn to run", () => {
    const now = readState(w.run(id)).overseer;
    return now?.turn === 2 && now.running === true;
  });

  assert.deepEqual(await holdEntry(w.home, id, { entry: "~overseer", pid: process.pid }), { given: true });
  const held = readState(w.run(id)).overseer!;
  assert.deepEqual([held.running, held.goOn, held.turn], [undefined, true, 2], "the hold was given once the overseer's turn had ended");
  releaseHold(w.home, id, { entry: "~overseer" });

  assert.equal(await w.settled(id), "done");
  const turns = w.turns();
  const asking = turns.find((line) => line.prompt!.includes("asks this question"))!;
  const after = turns.find((line) => promptOf(line) === "Continue the task.");
  assert.equal(after?.sessionId, asking.sessionId, "the overseer went on in its session");
  assert.equal(after?.resume, true);
  assert.equal(w.record(id).result, "Built on SQLite.");
});

test("two resumes at once of an interrupted run start one worker, and the entry goes on once", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id, pid } = startRun(w.home, ONE, { project: w.projectDir });
  await delivered(w, id, "fix");
  const session = readState(w.run(id)).frames[""]!.sessions.fix!.id;
  process.kill(pid!, "SIGKILL");
  await w.until("the worker to end", () => !alive(pid!), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");

  const both = await Promise.allSettled([resumeRun(w.home, id), resumeRun(w.home, id)]);
  const started = both.flatMap((one) => (one.status === "fulfilled" ? [one.value] : []));
  const refused = both.flatMap((one) => (one.status === "rejected" ? [(one.reason as Error).message] : []));
  assert.equal(started.length, 1, "one resume started a worker");
  assert.deepEqual(refused, [`Run ${id} runs already.`]);
  const worker = started[0]!.pid!;
  assert.notEqual(worker, pid);
  assert.equal(w.record(id).pid, worker);

  assert.equal(await w.settled(id), "done");
  const turns = w.turns();
  assert.deepEqual(turns.map(promptOf), ["Fix the bug.", "Continue the task."]);
  assert.equal(turns[1]!.sessionId, session);
});

test("tells kept while a run is stopped go one at a time after the resume, each as its own prompt, so a kept /compact runs as a command", async (t) => {
  const w = world(t, [
    { match: "Fix the dates\\.$", program: "codex", sleep: { ms: 60_000 }, calls: [] },
    // Long enough that a steer of the kept /compact would reach this turn.
    { match: "^Use ISO dates\\.", program: "codex", sleep: { ms: 1500 }, calls: [] },
    { match: "^Continue, or call handoff", program: "codex", calls: [handoff("ISO dates it is.")] },
  ]);
  const { id } = startRun(w.home, plan("dates", [agent("fix", "Fix the dates.", { harness: "codex" })]), { project: w.projectDir });
  await delivered(w, id, "fix");
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  const waits = `Run ${id} is stopped, so the message waits for sous resume ${id}.`;
  assert.equal(tellRun(w.home, id, { text: "Use ISO dates." }), `Sent to fix.1. ${waits}`);
  assert.equal(tellRun(w.home, id, { entry: "fix", text: "/compact" }), `Sent to fix.1. ${waits}`);
  assert.equal(w.record(id).status, "stopped", "a tell to a stopped run starts nothing");

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "ISO dates it is.");
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Fix the dates.", "Use ISO dates.", CONTINUE],
  );
  assert.deepEqual(steers(w, "read"), [], "no kept tell went into a running turn");
  const log = w.log();
  const told = log.findIndex((line) => line.prompt === "Use ISO dates.");
  const compact = log.findIndex((line) => line.compact === true);
  const after = log.findIndex((line) => line.prompt === CONTINUE);
  assert.ok(told >= 0 && compact > told && after > compact, "the session got the text, then ran /compact, then went on");
  const session = readState(w.run(id)).frames[""]!.sessions.fix!.id;
  assert.ok(
    log.filter((line) => line.prompt !== undefined || line.compact).every((line) => line.sessionId === session),
    "every turn ran in the step's session",
  );
});

test("discard deletes a run that does not run, with its worktree and its branch", async (t) => {
  const w = world(t, CUT_THEN_GO_ON);
  const { id, branch, folder } = startRun(w.home, ONE, { project: w.projectDir });
  assert.ok(branch && existsSync(folder));
  await delivered(w, id, "fix");
  await assert.rejects(discardRun(w.home, id), { message: `Run ${id} runs. Stop the run first with sous stop ${id}.` });

  await stopRun(w.home, id);
  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  assert.ok(!existsSync(w.run(id).dir));
  assert.ok(!existsSync(folder));
  assert.equal(git(w.projectDir, "branch", "--list", branch), "");
  await assert.rejects(discardRun(w.home, id), { message: `There is no run ${id}.` });
});
