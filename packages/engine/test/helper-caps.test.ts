// The modes and caps of helpers, on the fakes with a real worker process (design 8.3 and 5.2 part
// 6): `off` refuses start and tell, `ask` waits for the person's approval with the exits approve
// and refuse, and a start past `max` or `depth` is refused with the cap and how to raise it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { approveRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { runView } from "../src/views.js";
import { agent, plan } from "./helpers/plan.js";
import { handoff, promptOf, repliesOf, world, type FakeCallRule, type FakeLine, type World } from "./helpers/world.js";

/** A ticket of one step whose agent has these helpers. */
const ticket = (helpers: { mode: "off" | "on" | "ask"; max: number; depth: number }) => plan("ticket", [agent("implement", "Implement the ticket.", { helpers })]);

/** A call of the tool start. */
const start = (name: string, prompt: string, more: Record<string, unknown> = {}): FakeCallRule => ({ tool: "start", args: { name, prompt, ...more } });

/** The note of a turn, without the blank line the Claude adapter ends it with. */
const noteOf = (line: FakeLine) => line.texts![0]!.replace(/\n\n$/, "");

/** The turn whose step prompt is `prompt`. */
const turnOf = (w: World, prompt: string): FakeLine => {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
};

/** The helper events of a run, as [name, what]. */
const helperEvents = (w: World, id: string) => readEvents(w.run(id)).flatMap((event) => (event.kind === "helper" ? [[event.name, event.what]] : []));

const NO_HELPERS = "This step does not allow helpers. Do the side task yourself.";

test("with helpers off, start and tell are refused and the step's message does not offer helpers", async (t) => {
  const w = world(t, [{ match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), { tool: "tell", args: { helper: "scout", message: "Hi." } }, handoff("Did it myself.")] }]);
  const { id } = startRun(w.home, ticket({ mode: "off", max: 8, depth: 2 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const first = turnOf(w, "Implement the ticket.");
  assert.doesNotMatch(noteOf(first), /helpers/);
  assert.deepEqual(repliesOf(first.calls).slice(0, 2), [
    [false, NO_HELPERS],
    [false, NO_HELPERS],
  ]);
  assert.deepEqual(helperEvents(w, id), []);
});

test("with helpers ask, a start waits for the person's approval, and the helper starts once approved", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.", { why: "To find the code first." })] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, ticket({ mode: "ask", max: 2, depth: 2 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");

  const first = turnOf(w, "Implement the ticket.");
  assert.match(noteOf(first), /\n\nYou may start helpers in this step, at most 2\. The person approves each one first\.\n\n/);
  assert.deepEqual(repliesOf(first.calls), [
    [true, "Asked the person to approve the helper scout. It starts once they approve, and a refusal comes to you as a message. Go on with your work, or end your turn without a handoff to wait."],
  ]);
  assert.equal(w.turns().length, 1, "the helper waits for the approval");
  const view = runView(w.home, id);
  assert.deepEqual(
    view.waits.map((wait) => [wait.kind, wait.entry, wait.text, wait.exits!.map((exit) => exit.name)]),
    [
      [
        "approval",
        "implement.1/~scout",
        "implement.1 asks to start the helper scout: a plain session on Claude Code, since no workflow or agent is named scout. Why: To find the code first.\n\nIts task:\n\nFind the parser.",
        ["approve", "refuse"],
      ],
    ],
  );
  assert.equal(view.can.approve, true);
  const approval = readEvents(w.run(id)).find((event) => event.kind === "approval");
  assert.deepEqual(approval && [approval.entry, approval.helper, approval.exits], ["implement.1", "implement.1/~scout", ["approve", "refuse"]]);

  assert.equal(approveRun(w.home, id, { entry: "implement.1/~scout" }), "Chose the exit approve at implement.1/~scout.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Done.");
  assert.deepEqual(helperEvents(w, id), [
    ["scout", "started"],
    ["scout", "ended"],
  ]);
});

test("with helpers ask, a refusal reaches the starter as a message with the person's note", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "The person refused", calls: [handoff("Did it myself.")] },
  ]);
  const { id } = startRun(w.home, ticket({ mode: "ask", max: 2, depth: 2 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "waiting");
  assert.equal(approveRun(w.home, id, { exit: "refuse", note: "Do it yourself." }), "Chose the exit refuse at implement.1/~scout.");
  assert.equal(await w.settled(id), "done");
  assert.equal(w.record(id).result, "Did it myself.");
  assert.deepEqual(
    w.turns().map(promptOf),
    ["Implement the ticket.", "The person refused to start the helper scout. Their note:\n\nDo it yourself."],
  );
  assert.deepEqual(helperEvents(w, id), [["scout", "refused"]]);
  assert.deepEqual(runView(w.home, id).frame.steps[0]!.entries[0]!.frames, [], "a refused helper has no frame");
});

test("a start past max is refused with the cap and how to raise it", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser."), start("critic", "Read the tests.")] },
    { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, ticket({ mode: "on", max: 1, depth: 2 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(repliesOf(turnOf(w, "Implement the ticket.").calls)[1], [
    false,
    "This entry started 1 helper already, the cap of the step implement, so critic does not start. Do the side task yourself. The cap is `max` under `helpers`. A step sets it in the workflow file, and `defaults` set it in the workflow, in `.sous/config.json` or in `~/.sous/config.json`.",
  ]);
  assert.deepEqual(helperEvents(w, id), [
    ["scout", "started"],
    ["scout", "ended"],
  ]);
});

test("a helper's steps may start helpers while depth remains, and a start past depth is refused", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [start("scout", "Find the parser.")] },
    { match: "Find the parser\\.$", calls: [start("deep", "Dig deeper."), handoff("Found it.")] },
    { match: "The helper scout is done", calls: [handoff("Done.")] },
  ]);
  const { id } = startRun(w.home, ticket({ mode: "on", max: 8, depth: 1 }), { project: w.projectDir });
  assert.equal(await w.settled(id), "done");
  const scout = turnOf(w, "Find the parser.");
  assert.doesNotMatch(noteOf(scout), /You may start helpers/, "the scout's step offers no helpers past the depth");
  assert.deepEqual(repliesOf(scout.calls)[0], [
    false,
    "A helper here would be 2 levels of helpers below the step implement, past its cap of 1, so deep does not start. Do the side task yourself. The cap is `depth` under `helpers`. A step sets it in the workflow file, and `defaults` set it in the workflow, in `.sous/config.json` or in `~/.sous/config.json`.",
  ]);
  assert.deepEqual(helperEvents(w, id), [
    ["scout", "started"],
    ["scout", "ended"],
  ]);
});
