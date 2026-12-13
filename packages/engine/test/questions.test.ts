// Questions, on the fakes with a real worker process (design 5.4 and 6.7): a question makes the run
// wait and tell's answer is the agent's next message, a tell with by records its entry as the
// answer's and the agent reads that the entry answered (decision 105), three turns in a row with no
// handoff make sous ask the person about the entry, and only sous's own prompts keep that count
// going, so a tell, a steered tell, a kept tell or a join, on a running or a stopped run, starts it
// over, and a hands-off question nobody answers does not stop it (decision 107), a hands-off run
// refuses the question, an overseer answers in the person's place and gives the question to the
// person after three turns with no answer, a join to the overseer starts its count over, and the
// overseer's folder holds its input.md and an
// entry.json that ends with the run and goes on again after a resume (decision 61).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { holdEntry, releaseHold, resumeRun, stopRun, tellRun } from "../src/control.js";
import { entryDir, readEntry, readTranscript } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import type { PlanStep } from "../src/plan.js";
import { startRun } from "../src/dispatch.js";
import { agent, plan } from "./helpers/plan.js";
import { readHold, readState } from "../src/store.js";
import { runView } from "../src/views.js";
import { ask, handoff, promptOf, release, repliesOf, steers, world } from "./helpers/world.js";

const CONTINUE = "Continue, or call handoff when this step's work is done.";

/** The avatar the plan helper gives every agent step. */
const SAGE = { shape: "circle", color: "sage" } as const;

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

test("a tell with by that answers a question records that entry as the answer's by, and the agent reads that the entry answered", async (t) => {
  const w = world(t, [
    { match: "^lead\\.1 answered", calls: [handoff("Built on SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  assert.equal(tellRun(w.home, id, { text: "Use SQLite.", by: "lead.1" }), "Sent to build.1.");
  assert.equal(await w.settled(id), "done");
  const answers = readEvents(w.run(id)).filter((event) => event.kind === "answer");
  assert.deepEqual(
    answers.map((event) => [event.entry, event.text, event.by]),
    [["build.1", "Use SQLite.", "lead.1"]],
  );
  assert.equal(w.turns()[1]!.prompt, "lead.1 answered:\n\nUse SQLite.");
  assert.equal(w.record(id).result, "Built on SQLite.");
});

/** The question sous asks about build.1 after three turns in a row with no handoff (decision 107). */
const BARE = "build.1 ended three turns in a row without calling handoff. Tell it what to do, or stop the run.";

test("after three turns in a row with no handoff and no question, sous asks the person about the entry, and the tell that answers it reaches the agent as a message and starts the count over", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", times: 3, calls: [] },
    { match: "^Continue, or call handoff", calls: [handoff("Built on SQLite.")] },
    { match: "^Use SQLite\\.$", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(w.turns().map(promptOf), ["Build the store.", CONTINUE, CONTINUE], "the third Continue is not sent");
  const questions = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    questions.map((event) => [event.entry, event.text, event.to, event.from]),
    [["build.1", BARE, "person", "sous"]],
  );
  assert.deepEqual(runView(w.home, id).waits, [{ kind: "question", entry: "build.1", text: BARE, since: questions[0]!.at, from: "sous", avatar: SAGE }]);

  assert.equal(tellRun(w.home, id, { text: "Use SQLite." }), "Sent to build.1.");
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(w.turns().map(promptOf), ["Build the store.", CONTINUE, CONTINUE, "Use SQLite.", CONTINUE, CONTINUE], "the tell is the agent's message, and the first of a new count");
  const answers = readEvents(w.run(id)).filter((event) => event.kind === "answer");
  assert.deepEqual(
    answers.map((event) => [event.entry, event.text, event.by]),
    [["build.1", "Use SQLite.", "person"]],
  );
  assert.equal(w.record(id).result, "Built on SQLite.");
});

test("tells kept while a run is stopped are read one by one after the resume, each the first of a new count, so sous asks only after two Continues of its own", async (t) => {
  const w = world(t, [
    { match: "Build the store", sleep: { ms: 60_000 }, calls: [] },
    { match: "^Note (one|two|three)\\.$", calls: [] },
    { match: "^Continue, or call handoff", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  await w.until("build's program to have its message", () => readState(w.run(id)).frames[""]?.sessions.build?.id !== undefined);
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  for (const note of ["Note one.", "Note two.", "Note three."]) tellRun(w.home, id, { text: note });

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(w.turns().map(promptOf), ["Build the store.", "Note one.", "Note two.", "Note three.", CONTINUE, CONTINUE]);
  assert.deepEqual(steers(w, "read"), [], "no kept tell went into a running turn");
  const questions = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    questions.map((event) => [event.entry, event.text, event.from]),
    [["build.1", BARE, "sous"]],
  );
});

test("a tell that steers a turn starts the count of turns with no handoff over", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue, or call handoff", times: 1, calls: [] },
    { match: "^Continue, or call handoff", calls: [handoff("Built on SQLite.")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  await w.until("the second turn of build.1 to run", () => {
    const current = readState(w.run(id)).frames[""]?.current;
    return current?.turn === 2 && current.running === true;
  });
  assert.equal(tellRun(w.home, id, { text: "Use SQLite." }), "Sent to build.1.");

  assert.equal(await w.settled(id), "done");
  assert.deepEqual(steers(w, "read"), ["Use SQLite."], "the running turn read the tell");
  assert.deepEqual(w.turns().map(promptOf), ["Build the store.", CONTINUE, CONTINUE, CONTINUE], "the steered turn is the first of a new count");
  assert.deepEqual(readEvents(w.run(id)).filter((event) => event.kind === "question"), []);
  assert.equal(w.record(id).result, "Built on SQLite.");
});

test("a turn the person cuts to join the session starts the count over, so the two turns after the join do not make sous ask", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue, or call handoff", calls: [] },
    { match: "^Continue the task\\.$", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  await w.until("the second turn of build.1 to run", () => {
    const current = readState(w.run(id)).frames[""]?.current;
    return current?.turn === 2 && current.running === true;
  });
  assert.deepEqual(await holdEntry(w.home, id, { entry: "build", pid: process.pid }), { given: true });
  assert.deepEqual(readHold(w.run(id)), { entry: "build.1", pid: process.pid, given: true });
  releaseHold(w.home, id, { entry: "build.1" });

  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Build the store.", CONTINUE, "Continue the task.", CONTINUE, CONTINUE],
    "the cut turn starts a new count, so sous asks only after the third whole turn after the join",
  );
  const questions = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    questions.map((event) => [event.entry, event.text, event.from]),
    [["build.1", BARE, "sous"]],
  );
});

test("a join to a stopped run starts the count over, though the person leaves before the resume, so sous asks only after three whole turns after the resume", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue, or call handoff", calls: [] },
    { match: "^Continue the task\\.$", calls: [] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  await w.until("the third turn of build.1 to run", () => {
    const current = readState(w.run(id)).frames[""]?.current;
    return current?.turn === 3 && current.running === true;
  });
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.equal(readState(w.run(id)).frames[""]!.current!.bare, 2, "two turns with no handoff before the stop, and the cut one adds nothing");
  assert.deepEqual(await holdEntry(w.home, id, { entry: "build", pid: process.pid }), { given: true });
  releaseHold(w.home, id, { entry: "build.1" });

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Build the store.", CONTINUE, CONTINUE, "Continue the task.", CONTINUE, CONTINUE],
    "the join starts a new count, so the first turn after the resume is its first",
  );
  const questions = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    questions.map((event) => [event.entry, event.text, event.from]),
    [["build.1", BARE, "sous"]],
  );
});

test("in a hands-off run, a question nobody answers does not stop the count, so an agent that asks in each turn still ends in sous's wait", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "^Continue, or call handoff", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, handsOff: true });
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(w.turns().map(promptOf), ["Build the store.", CONTINUE, CONTINUE]);
  const questions = readEvents(w.run(id)).filter((event) => event.kind === "question");
  assert.deepEqual(
    questions.map((event) => [event.text, event.to, event.from]),
    [
      ["Which database should I use?", "nobody", undefined],
      ["Which database should I use?", "nobody", undefined],
      ["Which database should I use?", "nobody", undefined],
      [BARE, "person", "sous"],
    ],
  );
  assert.deepEqual(runView(w.home, id).waits, [{ kind: "question", entry: "build.1", text: BARE, since: questions[3]!.at, from: "sous", avatar: SAGE }]);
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
    // The overseer's handoff sends the answer before its turn ends. The build's next turn waits
    // until the overseer's turn has ended, so the end of the run does not cut it.
    { match: "^The overseer answered", hold: "overseer-ended", calls: [handoff("Built on SQLite.")] },
    { match: "asks this question", mark: "overseer-ended", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const overseer = { harness: "claude" as const, avatar: { shape: "circle" as const, color: "sage" as const } };
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer });
  assert.equal(await w.settled(id), "done");

  // Each turn is found by its prompt, so the order of the overseer's turn and the build's next
  // turn in the log does not matter.
  const turns = w.turns();
  assert.equal(turns.length, 3);
  const asking = turns.find((line) => promptOf(line) === "Build the store.");
  const overseeing = turns.find((line) => line.prompt!.includes("asks this question"));
  const answered = turns.find((line) => line.prompt!.startsWith("The overseer answered"));
  assert.ok(asking && overseeing && answered, "the build's question, the overseer's turn and the build's turn after the answer");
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

/** A question as sous sends it to the overseer (6.7). */
const toOverseer = (question: string): string =>
  `The step build asks this question, in its entry build.1:\n\n${question}\n\nWhen you have the answer, call the tool handoff with it as your message. It goes to the step that asked.`;

const OVERSEER = { harness: "claude" as const, avatar: { shape: "circle" as const, color: "sage" as const } };

test("an overseer that ends three turns in a row with no answer gives the question to the person on behalf of the entry that asked, and the person's tell answers that entry", async (t) => {
  const w = world(t, [
    { match: "^The person answered:\n\nUse SQLite\\.$", calls: [handoff("Built on SQLite.")] },
    { match: "asks this question", calls: [] },
    { match: "^Continue, or call handoff", calls: [] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer: OVERSEER });
  assert.equal(await w.settled(id), "waiting");
  const turns = w.turns();
  assert.equal(turns.length, 4, turns.map(promptOf).join(" | "));
  assert.equal(promptOf(turns[0]!), "Build the store.");
  assert.match(turns[1]!.prompt!, /asks this question/);
  assert.deepEqual(turns.slice(2).map(promptOf), [CONTINUE, CONTINUE], "the overseer's third Continue is not sent");
  assert.ok(turns.slice(1).every((line) => line.sessionId === turns[1]!.sessionId), "the three turns are the overseer's");
  const state = readState(w.run(id));
  assert.equal(state.overseer!.turn, 3);
  assert.equal(state.overseer!.asking, undefined, "the overseer has the question no more");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "question" ? [[event.entry, event.text, event.to, event.from]] : [])),
    [
      ["build.1", "Which database should I use?", "overseer", undefined],
      ["build.1", "Which database should I use?", "person", undefined],
    ],
  );
  const toPerson = readEvents(w.run(id)).find((event) => event.kind === "question" && event.to === "person")!;
  assert.deepEqual(runView(w.home, id).waits, [{ kind: "question", entry: "build.1", text: "Which database should I use?", since: toPerson.at, avatar: SAGE }]);

  assert.equal(tellRun(w.home, id, { text: "Use SQLite." }), "Sent to build.1.");
  assert.equal(await w.settled(id), "done");
  const answered = w.turns()[4]!;
  assert.equal(answered.prompt, "The person answered:\n\nUse SQLite.");
  assert.equal(answered.sessionId, turns[0]!.sessionId);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "answer" ? [[event.entry, event.by]] : [])),
    [["build.1", "person"]],
  );
  assert.equal(readEntry(w.run(id), "~overseer")!.turns, 3);
  assert.equal(w.record(id).result, "Built on SQLite.");
});

test("a join to the overseer's session while the run is at rest starts its count over, so after the resume it gets three turns before the question goes to the person", async (t) => {
  const w = world(t, [
    { match: "asks this question", calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [] },
    { match: "^Continue, or call handoff", times: 1, calls: [], sleep: { ms: 60_000 } },
    { match: "^Continue, or call handoff", calls: [] },
    { match: "^Continue the task\\.$", calls: [] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer: OVERSEER });
  await w.until("the overseer's third turn to run", () => {
    const overseer = readState(w.run(id)).overseer;
    return overseer?.turn === 3 && overseer.running === true;
  });
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.equal(readState(w.run(id)).overseer!.bare, 2, "two turns with no answer before the stop, and the cut one adds nothing");
  assert.deepEqual(await holdEntry(w.home, id, { entry: "~overseer", pid: process.pid }), { given: true });
  releaseHold(w.home, id, { entry: "~overseer" });

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "waiting");
  const turns = w.turns();
  assert.equal(promptOf(turns[0]!), "Build the store.");
  assert.match(turns[1]!.prompt!, /asks this question/);
  assert.deepEqual(
    turns.slice(2).map(promptOf),
    [CONTINUE, CONTINUE, "Continue the task.", CONTINUE, CONTINUE],
    "the join starts the overseer's count over, so it gets three turns after the resume",
  );
  assert.ok(turns.slice(1).every((line) => line.sessionId === turns[1]!.sessionId), "the turns after the first are the overseer's");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "question" ? [[event.entry, event.to]] : [])),
    [
      ["build.1", "overseer"],
      ["build.1", "person"],
    ],
  );
});

test("the overseer's input.md holds its note and each question as sous sent it, and its entry ends when the run is done", async (t) => {
  // Each build turn after an answer waits until the overseer's turn has ended, so the next question
  // starts a turn of its own and the end of the run cuts no turn.
  const w = world(t, [
    { match: "^The overseer answered:\n\nPort 8080", hold: "port-answered", calls: [handoff("Built on SQLite, on port 8080.")] },
    { match: "^The overseer answered:\n\nUse SQLite", hold: "database-answered", calls: [ask("Which port should it listen on?")] },
    { match: "asks this question[\\s\\S]*Which port", mark: "port-answered", calls: [handoff("Port 8080.")] },
    { match: "asks this question[\\s\\S]*Which database", mark: "database-answered", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer: OVERSEER });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Built on SQLite, on port 8080.");

  const dir = entryDir(w.run(id), "~overseer");
  assert.equal(
    readFileSync(join(dir, "input.md"), "utf8"),
    [
      "You are the overseer of this run of the workflow one. You answer the questions of its steps in the person's place.",
      toOverseer("Which database should I use?"),
      toOverseer("Which port should it listen on?"),
    ].join("\n\n"),
  );
  const file = readEntry(w.run(id), "~overseer")!;
  assert.equal(file.turns, 2);
  assert.ok(file.endedAt, "the overseer's entry.json has endedAt");
});

test("the overseer's entry ends when the run fails", async (t) => {
  // The build's turn after the answer waits until the overseer's turn has ended, so the end of the run does not cut it.
  const w = world(t, [
    { match: "^The overseer answered", hold: "overseer-ended", calls: [handoff("Built on SQLite.")] },
    { match: "asks this question", mark: "overseer-ended", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "Do a\\.$", calls: [], fail: "The model is overloaded." },
  ]);
  // The build hands off to a parallel step whose one branch's turn fails, so the run fails.
  const fan: PlanStep = { kind: "parallel", id: "fan", exits: [{ name: "done", to: "done" }], inputs: [], branches: [{ id: "a", plan: plan("a", [agent("a", "Do a.")]) }] };
  const p = plan("one", [agent("build", "Build the store.", { exits: [{ name: "fan", to: "fan" }] }), fan]);
  const { id } = startRun(w.home, p, { project: w.projectDir, overseer: OVERSEER });
  assert.equal(await w.settled(id), "failed");
  assert.equal(w.record(id).reason, "fan.1/a/a.1: API Error: 500 The model is overloaded. (failed)");
  const file = readEntry(w.run(id), "~overseer")!;
  assert.equal(file.turns, 1);
  assert.ok(file.endedAt, "the overseer's entry.json has endedAt");
});

test("a resume takes endedAt away from the overseer's entry.json, and the run's end sets it again", async (t) => {
  const w = world(t, [
    // The resumed turn shows a tool call in the transcript, then waits at its hold.
    { match: "^Continue the task\\.$", tool: "touch at-hold.txt", hold: "go", calls: [handoff("Built on SQLite.")] },
    { match: "^The overseer answered", fail: "The model is overloaded.", calls: [] },
    { match: "asks this question", calls: [handoff("Use SQLite.")] },
    { match: "Build the store", calls: [ask("Which database should I use?")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir, overseer: OVERSEER });
  assert.equal(await w.settled(id), "failed");
  assert.ok(readEntry(w.run(id), "~overseer")!.endedAt, "the failed run's overseer entry has endedAt");

  await resumeRun(w.home, id);
  await w.until("the build's turn to wait at its hold", () => JSON.stringify(readTranscript(w.run(id), "build.1")).includes("at-hold.txt"));
  assert.equal(w.record(id).status, "running");
  assert.equal(readEntry(w.run(id), "~overseer")!.endedAt, undefined, "the overseer's entry goes on while the run does");

  release(w, "go");
  assert.equal(await w.settled(id), "done");
  assert.ok(readEntry(w.run(id), "~overseer")!.endedAt, "the done run's overseer entry has endedAt");
});
