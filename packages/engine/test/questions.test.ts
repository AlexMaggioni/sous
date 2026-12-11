// Questions, on the fakes with a real worker process (design 5.4 and 6.7): a question makes the run
// wait and tell's answer is the agent's next message, a hands-off run refuses the question, and an
// overseer answers in the person's place.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tellRun } from "../src/control.js";
import { entryDir, readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/runs.js";
import { agent, plan } from "./helpers/plan.js";
import { ask, handoff, repliesOf, world } from "./helpers/world.js";

test("on ask the run waits, tell answers, and the answer is the agent's next message in its session", async (t) => {
  const w = world(t, [
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const [asking] = w.turns();
  assert.deepEqual(repliesOf(asking!.calls), [[true, "Asked the person. End your turn now. The answer comes as your next message."]]);
  const question = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    question.map((event) => [event.entry, event.text, event.to]),
    [["build.1", "Which database should I use?", "person"]],
  );
  assert.equal(w.record(id).endedAt, undefined);

  assert.equal(tellRun(w.home, id, { text: "Use SQLite." }), "Sent to build.1.");
  assert.equal(await w.settled(id), "done");
  const answered = w.turns()[1]!;
  assert.equal(answered.prompt, "The person answered:\n\nUse SQLite.");
  assert.equal(answered.sessionId, asking!.sessionId);
  const answers = readEvents(w.run(id)).filter((event) => event.kind === "answer");
  assert.deepEqual(
    answers.map((event) => [event.entry, event.text, event.by]),
    [["build.1", "Use SQLite.", "person"]],
  );
  assert.equal(w.record(id).result, "Built on SQLite.");
});

test("a hands-off run refuses the question, keeps it in the events, and the turn goes on", async (t) => {
  const w = world(t, [{ match: "Build the store", calls: [ask("Which database should I use?"), handoff("Built on SQLite, as the notes say.")] }]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, handsOff: true });
  assert.equal(await w.settled(id), "done");

  const [turn] = w.turns();
  assert.deepEqual(repliesOf(turn!.calls)[0], [false, "Nobody is available. Decide yourself, write what you assumed in the notes, and go on."]);
  assert.match(turn!.system!, /Nobody answers questions in this run\./);
  const question = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    question.map((event) => [event.text, event.to]),
    [["Which database should I use?", "nobody"]],
  );
});

test("an overseer answers a question in the person's place, and its handoff message is the answer", async (t) => {
  const w = world(t, [
    { match: "^The overseer answered", calls: [handoff("Built on SQLite.")] },
    { match: "asks this question", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const overseer = { harness: "claude" as const, avatar: { shape: "circle" as const, color: "sage" as const } };
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer });
  assert.equal(await w.settled(id), "done");

  const [asking, overseeing, answered] = w.turns();
  assert.deepEqual(repliesOf(asking!.calls), [[true, "Asked the overseer, who answers in the person's place. End your turn now. The answer comes as your next message."]]);
  assert.match(overseeing!.prompt!, /You are the overseer of this run of the workflow one\./);
  assert.match(overseeing!.prompt!, /The step build asks this question, in its entry build\.1:\n\nWhich database should I use\?/);
  assert.notEqual(overseeing!.sessionId, asking!.sessionId);
  assert.deepEqual(repliesOf(overseeing!.calls), [[true, "Handed off. Your answer goes to the step build. End your turn now: nothing you write after this reaches anyone."]]);
  assert.equal(answered!.prompt, "The overseer answered:\n\nUse SQLite.");
  assert.equal(answered!.sessionId, asking!.sessionId);

  const events = readEvents(w.run(id));
  assert.deepEqual(
    events.flatMap((event) => (event.kind === "question" ? [[event.entry, event.to]] : event.kind === "answer" ? [[event.entry, event.by]] : [])),
    [
      ["build.1", "overseer"],
      ["build.1", "overseer"],
    ],
  );
  assert.ok(!events.some((event) => event.kind === "status" && event.status === "waiting"));
  assert.equal(readEntry(w.run(id), "~overseer")!.turns, 1);
  assert.ok(existsSync(join(entryDir(w.run(id), "~overseer"), "transcript.jsonl")));
});
