// Approval steps on the fakes with a real worker process (design 5.2, 6.5, 6.7 and 6.8): the run
// waits at an approval, also hands-off and with an overseer, the views show what waits, approve
// takes the first exit or the one named, a wrong exit or a stale entry is refused, the note
// reaches the next step, and a tell to an approval is refused with what the run is doing.

import assert from "node:assert/strict";
import { test } from "node:test";
import { approveRun, resumeRun, stopRun, tellRun } from "../src/control.js";
import { readEntry } from "../src/entries.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { runRows, runView } from "../src/views.js";
import { agent, approval, exit, plan } from "./helpers/plan.js";
import { ask, handoff, world, type World } from "./helpers/world.js";

const TEXT = "Is the draft ready?";
/** A draft, an approval that ships it or sends it back, and the shipping. */
const DRAFT = plan("w", [
  agent("draft", "Write the draft.", { exits: [exit("approve")] }),
  approval("approve", TEXT, [exit("ship"), exit("redo", "draft")]),
  agent("ship", "Ship the draft."),
]);
const RULES = [
  { match: "Write the draft", calls: [handoff("The draft is in draft.md.")] },
  { match: "Ship the draft", calls: [handoff("Shipped.")] },
  { match: "asks this question", calls: [handoff("Ship it.")] },
];

/** The entered events of a run, as [entry, from, exit]. */
const entered = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "entered" ? [[event.entry, event.from, event.exit]] : []));

/** The note an entry of a step after the approval gets, with the blank line the Claude adapter ends a note with. */
function noteAfter(step: string, n: number, exitName: string, note: string, exits: string): string {
  return [
    `You are in the step ${step} of the workflow w. This is entry ${n}.`,
    "",
    `The person chose the exit ${exitName} at the approval step approve. Their note:`,
    "",
    note,
    "",
    `When the work of this step is done, call the tool handoff with your message. ${exits}`,
    "",
    "The task of this step follows.",
    "",
    "",
  ].join("\n");
}

test("an approval stops a hands-off run, the views show it, approve with no exit takes the first, and the note reaches the next step", async (t) => {
  const w = world(t, RULES);
  const { id } = startRun(w.home, DRAFT, { project: w.projectDir, handsOff: true });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(w.turns().length, 1, "no turn runs while the approval waits");
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "approval" ? [[event.entry, event.text, event.exits, event.inputs]] : [])),
    [["approve.1", TEXT, ["ship", "redo"], []]],
  );

  const waits = [
    {
      kind: "approval",
      entry: "approve.1",
      text: TEXT,
      since: readEntry(w.run(id), "approve.1")!.startedAt,
      exits: [
        { name: "ship", to: "ship", taken: 0 },
        { name: "redo", to: "draft", taken: 0 },
      ],
      artifacts: [],
    },
  ];
  const view = runView(w.home, id);
  assert.deepEqual(view.waits, waits);
  assert.deepEqual(view.at, []);
  assert.deepEqual(view.can, { tell: false, approve: true, stop: true, resume: false, discard: true });
  const step = view.frame.steps.find((one) => one.id === "approve")!;
  assert.deepEqual([step.kind, step.state, step.entries.map((entry) => [entry.path, entry.state])], ["approval", "waiting", [["approve.1", "waiting"]]]);
  assert.deepEqual(runRows(w.home)[0]!.waits, waits);

  const doing = `Run ${id} is waiting, with approve.1 waiting for sous approve.`;
  assert.throws(() => tellRun(w.home, id, { text: "Ship it." }), { message: `No step of run ${id} is at work or asking, so no step reads a message. ${doing}` });
  assert.throws(() => tellRun(w.home, id, { entry: "approve", text: "Ship it." }), { message: `approve is not at work or asking, so it reads no message. ${doing}` });

  assert.equal(approveRun(w.home, id, { note: "Looks good. Ship it." }), "Chose the exit ship at approve.1.");
  assert.deepEqual(runView(w.home, id).waits, [], "a choice the worker has not taken in yet waits no more");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Shipped.");
  assert.deepEqual(w.turns()[1]!.texts, [noteAfter("ship", 1, "ship", "Looks good. Ship it.", "It ends the run, as its result."), "Ship the draft."]);
  assert.deepEqual(
    readEvents(w.run(id)).flatMap((event) => (event.kind === "approved" ? [[event.entry, event.exit, event.note]] : [])),
    [["approve.1", "ship", "Looks good. Ship it."]],
  );
  assert.deepEqual(entered(w, id), [
    ["draft.1", undefined, undefined],
    ["approve.1", "draft.1", "approve"],
    ["ship.1", "approve.1", "ship"],
  ]);
  const file = readEntry(w.run(id), "approve.1")!;
  assert.deepEqual([file.kind, file.exit, file.to, typeof file.endedAt], ["approval", "ship", "ship", "string"]);
});

test("with an overseer the run still waits at an approval, a wrong exit and a stale entry are refused, and --exit takes the exit named", async (t) => {
  const w = world(t, RULES);
  const overseer = { harness: "claude" as const, avatar: { shape: "circle" as const, color: "sage" as const } };
  const { id } = startRun(w.home, DRAFT, { project: w.projectDir, overseer });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(w.turns().length, 1, "the overseer took no turn");

  assert.throws(() => approveRun(w.home, id, { exit: "nope" }), { message: "The approval approve.1 has no exit named nope. Its exits: ship, redo." });
  assert.equal(approveRun(w.home, id, { exit: "redo", note: "Split step 3 in two." }), "Chose the exit redo at approve.1.");
  assert.equal(await w.settled(id), "waiting");
  const [, again] = w.turns();
  assert.equal(again!.sessionId, w.turns()[0]!.sessionId, "the draft goes on in its session");
  assert.deepEqual(again!.texts, [noteAfter("draft", 2, "redo", "Split step 3 in two.", "It goes to the step approve."), "Write the draft."]);
  assert.deepEqual(runView(w.home, id).waits.map((wait) => wait.entry), ["approve.2"]);

  assert.throws(() => approveRun(w.home, id, { entry: "approve.1" }), {
    message: `approve.1 is not an approval that waits, so there is nothing to approve. Run ${id} is waiting, with approve.2 waiting for sous approve.`,
  });
  assert.equal(approveRun(w.home, id, { entry: "approve" }), "Chose the exit ship at approve.2.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Shipped.");
  assert.deepEqual(entered(w, id), [
    ["draft.1", undefined, undefined],
    ["approve.1", "draft.1", "approve"],
    ["draft.2", "approve.1", "redo"],
    ["approve.2", "draft.2", "approve"],
    ["ship.1", "approve.2", "ship"],
  ]);
  assert.ok(!w.turns().some((line) => line.prompt!.includes("overseer")), "no overseer session started");
  const step = runView(w.home, id).frame.steps.find((one) => one.id === "approve")!;
  assert.deepEqual(
    step.exits.map((one) => [one.name, one.taken]),
    [
      ["ship", 1],
      ["redo", 1],
    ],
  );
});

test("a choice made while the run is stopped waits for the resume", async (t) => {
  const w = world(t, RULES);
  const { id } = startRun(w.home, DRAFT, { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.equal((await stopRun(w.home, id)).status, "stopped");
  assert.deepEqual(runView(w.home, id).can.approve, true);

  assert.equal(approveRun(w.home, id, { exit: "ship" }), `Chose the exit ship at approve.1. Run ${id} is stopped, so the choice waits for sous resume ${id}.`);
  assert.equal(w.record(id).status, "stopped");
  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(w.turns()[1]!.texts![0], [
    "You are in the step ship of the workflow w. This is entry 1.",
    "",
    "The person chose the exit ship at the approval step approve.",
    "",
    "When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.",
    "",
    "The task of this step follows.",
    "",
    "",
  ].join("\n"));
});

test("approve is refused when no approval waits, when the run is done, and for a run that does not exist", async (t) => {
  const w = world(t, [
    { match: "Build the store", calls: [ask("Which database should I use?")] },
    { match: "^The person answered", calls: [handoff("Built on SQLite.")] },
  ]);
  const { id } = startRun(w.home, plan("one", [agent("build", "Build the store.")]), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.deepEqual(runView(w.home, id).can.approve, false);
  assert.throws(() => approveRun(w.home, id, {}), {
    message: `No approval of run ${id} waits, so there is nothing to approve. Run ${id} is waiting, with build.1 asking a question.`,
  });

  tellRun(w.home, id, { text: "Use SQLite." });
  assert.equal(await w.settled(id), "done");
  assert.throws(() => approveRun(w.home, id, {}), { message: `Run ${id} is done, so there is nothing to approve.` });
  assert.throws(() => approveRun(w.home, "nope", {}), { message: "There is no run nope." });
});
