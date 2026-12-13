// Exits, sessions and the cap, on the fakes with a real worker process (design 5.3, 6.2, 6.3 and
// 6.6): `to` picks an exit and a wrong or missing name is refused, a turn with no handoff is told
// to continue, a second handoff is refused, a loop back continues the session, a fresh step and a
// shared session name, and the cap that blocks the run until a resume allows one more entry.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeRun } from "../src/control.js";
import { entryDir } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { readState } from "../src/store.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { handoff, promptOf, repliesOf, world, type FakeLine } from "./helpers/world.js";

const CONTEXT = "The project is a small test.";

/** The turns whose prompt ends with `prompt`, in order. */
const turnsOf = (lines: FakeLine[], prompt: string): FakeLine[] => lines.filter((line) => promptOf(line).endsWith(prompt));

test("with several exits, `to` picks one, and a wrong name and a missing name are refused while the turn goes on", async (t) => {
  const w = world(t, [
    { match: "Review the change", calls: [handoff("Looks fine.", "merge"), handoff("Looks fine."), handoff("Fix the typo in README.md.", "fix")] },
    { match: "Fix what the review found", calls: [handoff("Fixed.")] },
  ]);
  const p = plan("review", [agent("review", "Review the change.", { exits: [exit("fix"), exit("ship", "done")] }), agent("fix", "Fix what the review found.")]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const [review, fix] = w.turns();
  assert.deepEqual(repliesOf(review!.calls), [
    [false, "This step has no exit named merge. Its exits: fix, ship."],
    [false, "Name the exit in `to`. This step's exits: fix, ship."],
    [true, "Handed off. The run goes to the step fix. End your turn now: nothing you write after this reaches anyone."],
  ]);
  assert.match(fix!.prompt!, /Fix the typo in README\.md\./);
  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "refused" ? [[event.entry, event.why]] : [])),
    [
      ["review.1", "exit"],
      ["review.1", "exit"],
    ],
  );
  const entered = events.filter((event) => event.kind === "entered");
  assert.deepEqual(
    entered.map((event) => [event.entry, event.from, event.exit]),
    [
      ["review.1", undefined, undefined],
      ["fix.1", "review.1", "fix"],
    ],
  );
  assert.equal(w.record(id).result, "Fixed.");
});

test("a turn that ends with no handoff is told to continue, in the same session", async (t) => {
  const w = world(t, [
    { match: "^Continue, or call handoff", calls: [handoff("Done.")] },
    { match: "Do the work", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const [first, second] = w.turns();
  assert.equal(second!.prompt, "Continue, or call handoff when this step's work is done.");
  assert.equal(second!.sessionId, first!.sessionId);
  assert.equal(readFileSync(join(entryDir(w.run(id), "work.1"), "message.md"), "utf8"), "Done.");
});

test("a second handoff in one entry is refused, and the first one stands", async (t) => {
  const w = world(t, [{ match: "Do the work", calls: [handoff("The first message."), handoff("The second message.")] }]);
  const { id } = startRun(w.home, plan("one", [agent("work", "Do the work.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  assert.deepEqual(repliesOf(w.turns()[0]!.calls), [
    [true, "Handed off. This was the last step, so the run ends with your message as its result. End your turn now."],
    [false, "You handed off already, and a step hands off once. End your turn now."],
  ]);
  assert.equal(w.record(id).result, "The first message.");
  assert.equal(readEvents(w.run(id)).filter((event) => event.kind === "handoff").length, 1);
});

/** A loop of write and review, where review sends the work back once and then ships it. */
function loop(options: { fresh?: boolean; maxEntries?: number } = {}) {
  return plan(
    "loop",
    [
      agent("write", "Write it.", { exits: [exit("review")], ...options }),
      agent("review", "Review it.", { exits: [exit("again", "write"), exit("ship", "done")] }),
    ],
    CONTEXT,
  );
}

test("a loop back continues the step's session, without the context a second time", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", times: 1, calls: [handoff("Shorter, please.", "again")] },
    { match: "Review it", calls: [handoff("Shipped.", "ship")] },
  ]);
  const { id } = startRun(w.home, loop(), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const writes = turnsOf(w.turns(), "Write it.");
  assert.equal(writes.length, 2);
  assert.equal(writes[1]!.sessionId, writes[0]!.sessionId);
  assert.ok(writes[0]!.prompt!.includes(CONTEXT));
  assert.ok(!writes[1]!.prompt!.includes(CONTEXT));
  assert.match(writes[1]!.prompt!, /Shorter, please\./);
  const reviews = turnsOf(w.turns(), "Review it.");
  assert.equal(reviews[1]!.sessionId, reviews[0]!.sessionId);
});

test("a fresh step gets a new session at each entry, with the context each time", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", times: 1, calls: [handoff("Shorter, please.", "again")] },
    { match: "Review it", calls: [handoff("Shipped.", "ship")] },
  ]);
  const { id } = startRun(w.home, loop({ fresh: true }), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const writes = turnsOf(w.turns(), "Write it.");
  assert.equal(writes.length, 2);
  assert.notEqual(writes[1]!.sessionId, writes[0]!.sessionId);
  assert.ok(writes[1]!.prompt!.includes(CONTEXT));
  assert.match(writes[1]!.prompt!, /Shorter, please\./);
});

test("steps that name one session share it, and the context comes once", async (t) => {
  const w = world(t, [
    { match: "Plan the change", calls: [handoff("The plan.")] },
    { match: "Build the change", calls: [handoff("Built.")] },
  ]);
  const p = plan("shared", [agent("plan", "Plan the change.", { exits: [exit("build")], session: "main" }), agent("build", "Build the change.", { session: "main" })], CONTEXT);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");

  const [first, second] = w.turns();
  assert.equal(second!.sessionId, first!.sessionId);
  assert.ok(first!.prompt!.includes(CONTEXT));
  assert.ok(!second!.prompt!.includes(CONTEXT));
  assert.match(second!.prompt!, /The plan\./);
});

test("the cap blocks the run and keeps its worktree and sessions, and a resume allows one more entry", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
  ]);
  const { id } = startRun(w.home, loop({ maxEntries: 2 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");

  const record = w.record(id);
  assert.equal(record.reason, "The step write was entered 2 times, its cap.");
  assert.ok(existsSync(record.folder));
  const sessions = readState(w.run(id)).frames[""]!.sessions;
  const writes = turnsOf(w.turns(), "Write it.");
  assert.equal(writes.length, 2);
  assert.equal(sessions.write!.id, writes[0]!.sessionId);
  const blocked = readEvents(w.run(id)).filter((event) => event.kind === "blocked");
  assert.deepEqual(
    blocked.map((event) => [event.entry, event.reason]),
    [["review.2", "The step write was entered 2 times, its cap."]],
  );

  // The review still sends the draft back, so the run blocks again after exactly one more entry.
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "blocked");
  const third = turnsOf(w.turns(), "Write it.");
  assert.equal(third.length, 3);
  assert.equal(third[2]!.sessionId, writes[0]!.sessionId);
  assert.match(third[2]!.prompt!, /Shorter, please\./);
  assert.match(third[2]!.prompt!, /This is entry 3 of at most 3\./);
  assert.equal(w.record(id).reason, "The step write was entered 3 times, its cap.");
  assert.deepEqual(
    readEvents(w.run(id))
      .filter((event) => event.kind === "blocked")
      .map((event) => [event.entry, event.reason]),
    [
      ["review.2", "The step write was entered 2 times, its cap."],
      ["review.3", "The step write was entered 3 times, its cap."],
    ],
  );

  w.rules([
    { match: "Write it", calls: [handoff("A short draft.")] },
    { match: "Review it", calls: [handoff("Shipped.", "ship")] },
  ]);
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  const after = turnsOf(w.turns(), "Write it.");
  assert.equal(after.length, 4);
  assert.equal(after[3]!.sessionId, writes[0]!.sessionId);
  assert.match(after[3]!.prompt!, /This is entry 4 of at most 4\./);
  assert.equal(w.record(id).result, "Shipped.");
});

test("a cap of 1 blocks the run with a reason that says once", async (t) => {
  const w = world(t, [
    { match: "Write it", calls: [handoff("A draft.")] },
    { match: "Review it", calls: [handoff("Shorter, please.", "again")] },
  ]);
  const { id } = startRun(w.home, loop({ maxEntries: 1 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "blocked");
  assert.equal(w.record(id).reason, "The step write was entered once, its cap.");
  assert.deepEqual(
    readEvents(w.run(id))
      .filter((event) => event.kind === "blocked")
      .map((event) => [event.entry, event.reason]),
    [["review.1", "The step write was entered once, its cap."]],
  );
});
