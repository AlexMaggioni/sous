// Helpers of helpers, on the fakes with a real worker process (design 8.3 and decision 116): a
// helper's step starts a helper of its own while the depth allows it, its frame is under the
// helper's entry, its steps name their starter by the starter's step and the helper that step is
// in, in their step line, their handoff, their question and the answer, and a handoff of the first
// starter stops both helpers and ends their programs.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { startRun } from "../src/dispatch.js";
import { readState } from "../src/store.js";
import { runView } from "../src/views.js";
import { agent, exit, plan } from "./helpers/plan.js";
import { ask, handoff, promptOf, release, repliesOf, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

const ON = { mode: "on", max: 8, depth: 2 } as const;

/** A ticket of one step whose agent may start helpers, and helpers of helpers below them. */
const TICKET = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: ON })]);

/** The ticket, with a step after it. */
const THEN_WRAP = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: ON, exits: [exit("next", "after")] }), agent("after", "Wrap up.")]);

/** A call of the tool start. */
const start = (name: string, prompt: string): FakeCallRule => ({ tool: "start", args: { name, prompt } });

/** A call of the tool tell, to a helper. */
const tell = (helper: string, message: string): FakeCallRule => ({ tool: "tell", args: { helper, message } });

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose step prompt is `prompt`. */
const turnOf = (w: World, prompt: string): FakeLine => {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
};

/** The helper events of a run, as [frame, entry, name, what]. */
const helperEvents = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "helper" ? [[event.frame, event.entry, event.name, event.what]] : []));

/** The reply to a start that worked, for a plain session that shares the starter's folder. */
const started = (name: string, folder: string) =>
  `Started the helper ${name}: a plain session on Claude Code, since no workflow or agent is named ${name}. It shares your folder ${folder}. Its result comes to you as a message from ${name}. Go on with your work, or end your turn without a handoff to wait for the result.`;

test("a helper's step starts a helper of its own while depth remains, under the helper's entry, and the new helper's step names its starter with that helper", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", calls: [start("deep", "Dig deeper.")] },
    { match: "Dig deeper\\.$", calls: [handoff("The parser is in src/parse.ts.")] },
    { match: "The helper deep is done", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");
  const folder = w.record(id).folder;

  assert.deepEqual(helperEvents(w, id), [
    ["", "implement.1", "scout", "started"],
    ["implement.1/~scout", "implement.1/~scout/main.1", "deep", "started"],
    ["implement.1/~scout", "implement.1/~scout/main.1", "deep", "ended"],
    ["", "implement.1", "scout", "ended"],
  ]);
  assert.deepEqual(repliesOf(turnOf(w, "Find the parser.").calls), [[true, started("deep", folder)]]);

  const deep = turnOf(w, "Dig deeper.");
  assert.equal(
    noteOf(deep),
    [
      "You are in the step main of the helper deep, which the step main of the helper scout started. This is entry 1.",
      "",
      "When the work of this step is done, call the tool handoff with your message. It ends the helper deep, and the message goes to the step main of the helper scout.",
      "",
      "The task of this step follows.",
    ].join("\n"),
  );
  assert.deepEqual(repliesOf(deep.calls), [
    [true, "Handed off. This was the last step of the helper deep, so your message goes to the step main of the helper scout, which started it. End your turn now."],
  ]);
  assert.equal(deep.cwd, folder, "the helper of a helper shares the folder its starter works in");
  assert.equal(noteOf(turnOf(w, "The parser is in src/parse.ts.")), "The helper deep is done. No helper of yours still works. The message below is from deep.");

  assert.ok(
    existsSync(join(w.run(id).dir, "steps", "implement", "1", "helpers", "scout", "steps", "main", "1", "helpers", "deep", "steps", "main", "1", "entry.json")),
    "a helper of a helper is helpers/<name> in its starter's entry folder",
  );
  const scout = runView(w.home, id).frame.steps[0]!.entries[0]!.frames[0]!;
  assert.deepEqual(
    scout.steps[0]!.entries[0]!.frames.map((frame) => [frame.path, frame.kind, frame.ended, frame.steps.map((step) => [step.id, step.entries.map((entry) => entry.path)])]),
    [["implement.1/~scout/main.1/~deep", "helper", true, [["main", ["implement.1/~scout/main.1/~deep/main.1"]]]]],
  );
});

test("a handoff of the first starter stops its helper and that helper's own helper, and ends the running program while the run goes on", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("quick", "Be quick."), start("scout", "Find the parser.")] },
    { match: "Be quick\\.$", hold: "quick-go", calls: [handoff("Quick.")] },
    { match: "Find the parser\\.$", calls: [start("deep", "Dig deeper.")] },
    { match: "Dig deeper\\.$", calls: [], sleep: { ms: 60_000 } },
    { match: "The helper quick is done", calls: [handoff("Enough.")] },
    { match: "Wrap up\\.$", hold: "after-go", calls: [handoff("Wrapped.")] },
  ]);
  const { id } = startRun(w.home, THEN_WRAP, { project: w.projectDir });
  await w.until("the turn of the helper's helper", () => w.turns().some((line) => promptOf(line) === "Dig deeper."));
  const pid = turnOf(w, "Dig deeper.").pid!;
  release(w, "quick-go");
  await w.until("the next step to be entered", () => readState(w.run(id)).frames[""]?.current?.path === "after.1");
  await w.until("the program of the helper's helper to end", () => !alive(pid), 5_000);
  assert.equal(w.record(id).status, "running", "the run still runs when the helpers' programs have ended");

  assert.deepEqual(helperEvents(w, id), [
    ["", "implement.1", "quick", "started"],
    ["", "implement.1", "scout", "started"],
    ["implement.1/~scout", "implement.1/~scout/main.1", "deep", "started"],
    ["", "implement.1", "quick", "ended"],
    ["", "implement.1", "scout", "stopped"],
    ["implement.1/~scout", "implement.1/~scout/main.1", "deep", "stopped"],
  ]);
  const state = readState(w.run(id));
  for (const path of ["implement.1/~scout", "implement.1/~scout/main.1/~deep"]) {
    assert.ok(state.frames[path]!.ended, `the frame ${path} has ended`);
    assert.equal(state.frames[path]!.current, undefined);
  }
  const scout = runView(w.home, id).frame.steps[0]!.entries[0]!.frames[1]!;
  const deep = scout.steps[0]!.entries[0]!.frames[0]!;
  assert.deepEqual(
    [scout, deep].map((frame) => [frame.path, frame.ended, frame.steps[0]!.entries[0]!.state]),
    [
      ["implement.1/~scout", true, "stopped"],
      ["implement.1/~scout/main.1/~deep", true, "stopped"],
    ],
  );

  release(w, "after-go");
  assert.equal(await w.settled(id, 20_000), "done");
  assert.equal(w.record(id).result, "Wrapped.");
});

test("a helper of a helper that asks reads that it asked the step main of the helper scout, and gets the answer from that step by that name", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", calls: [start("deep", "Dig deeper.")] },
    { match: "Dig deeper\\.$", calls: [ask("Which parser, the old or the new?")] },
    { match: "asks the question below", calls: [tell("deep", "The new one.")] },
    { match: "which started you, answered:", calls: [handoff("The new parser is in src/new.ts.")] },
    { match: "The helper deep is done", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");

  assert.deepEqual(repliesOf(turnOf(w, "Dig deeper.").calls), [
    [true, "Asked the step main of the helper scout, which started you and answers in the person's place. End your turn now. The answer comes as your next message."],
  ]);
  const answered = turnOf(w, "The step main of the helper scout, which started you, answered:\n\nThe new one.");
  assert.equal(answered.sessionId, turnOf(w, "Dig deeper.").sessionId, "the answer comes to deep's own session");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "answer" ? [[event.entry, event.by, event.text]] : [])),
    [["implement.1/~scout/main.1/~deep/main.1", "implement.1/~scout/main.1", "The new one."]],
  );
});
