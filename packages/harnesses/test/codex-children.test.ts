// The children a Codex step's thread starts, read frame by frame with no program: when a child
// holds the step, how each one ends, and what its events say. The frames follow the shapes spike
// S5 recorded from Codex 0.169.0. The last cases check that a parent's frame of an earlier turn,
// which Codex may send late, changes nothing.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Children } from "../src/codex/subagents.js";
import { newTally, tallyNotification } from "../src/codex/protocol.js";
import type { HistoryEntry, StepResult } from "../src/index.js";

type Subagent = NonNullable<StepResult["subagents"]>[number];

const PARENT = "thread-parent";
const CHILD = "thread-child";
const TURN = "turn-2";
const EARLIER = "turn-1";

/** A Children that records its events, read with the parent's thread and current turn. */
function tracker() {
  const events: Subagent[] = [];
  const children = new Children((event) => events.push(event));
  const read = (method: string, params: unknown, turn = TURN) => children.read(method, params, PARENT, turn);
  return { children, events, read };
}

/** A subAgentActivity item of the parent's turn that names the child. */
const activity = (kind: "started" | "interacted" | "interrupted" | "completed", id = `call_${kind}`) => ({
  type: "subAgentActivity",
  id,
  kind,
  agentThreadId: CHILD,
  agentPath: "/root/worker",
  model: null,
  reasoningEffort: null,
  startedAtMs: 1700000000000,
  completedAtMs: 1700000000000,
});

/** An item's start and completion on the parent's thread. */
function both(read: ReturnType<typeof tracker>["read"], item: object, turnId = TURN) {
  read("item/started", { threadId: PARENT, turnId, item });
  return read("item/completed", { threadId: PARENT, turnId, item });
}

/** The child's turn, its rootTurnId the parent's turn. */
const childTurn = (id: string, status: string) => ({ id, rootTurnId: TURN, items: [], itemsView: "summary", status, error: null, startedAt: 1700000000, completedAt: null, durationMs: null });

describe("the children of a Codex step", () => {
  test("a known child's next turn holds the step again, until that turn completes", () => {
    const t = tracker();
    both(t.read, activity("started"));
    t.read("turn/started", { threadId: CHILD, turn: childTurn("child-turn-1", "inProgress") });
    t.read("turn/completed", { threadId: CHILD, turn: childTurn("child-turn-1", "completed") });
    assert.equal(t.children.holds(), false);
    t.read("turn/started", { threadId: CHILD, turn: childTurn("child-turn-2", "inProgress") });
    assert.equal(t.children.holds(), true);
    assert.deepEqual(t.children.records(), [{ id: CHILD }]);
    assert.equal(t.read("turn/completed", { threadId: CHILD, turn: childTurn("child-turn-2", "completed") }), true);
    assert.equal(t.children.holds(), false);
    assert.deepEqual(t.events, [{ id: CHILD }, { id: CHILD, ended: "completed" }, { id: CHILD }, { id: CHILD, ended: "completed" }]);
    assert.deepEqual(t.children.records(), [{ id: CHILD, ended: "completed" }]);
  });

  test("an interacted activity that names an ended child holds the step again", () => {
    const t = tracker();
    both(t.read, activity("started"));
    t.read("turn/started", { threadId: CHILD, turn: childTurn("child-turn-1", "inProgress") });
    t.read("turn/completed", { threadId: CHILD, turn: childTurn("child-turn-1", "completed") });
    both(t.read, activity("interacted"));
    assert.equal(t.children.holds(), true);
    assert.deepEqual(t.children.records(), [{ id: CHILD }]);
    assert.deepEqual(t.events, [{ id: CHILD }, { id: CHILD, ended: "completed" }, { id: CHILD }]);
  });

  test("an interacted activity's completion after the child's turn has ended runs no child again", () => {
    // The parent's item starts while the child works, and its completion comes after the child's
    // turn/completed, with no next turn of the child's.
    const t = tracker();
    both(t.read, activity("started"));
    t.read("turn/started", { threadId: CHILD, turn: childTurn("child-turn-1", "inProgress") });
    t.read("item/started", { threadId: PARENT, turnId: TURN, item: activity("interacted") });
    t.read("turn/completed", { threadId: CHILD, turn: childTurn("child-turn-1", "completed") });
    t.read("item/completed", { threadId: PARENT, turnId: TURN, item: activity("interacted") });
    assert.equal(t.children.holds(), false);
    assert.deepEqual(t.children.records(), [{ id: CHILD, ended: "completed" }]);
    assert.deepEqual(t.events, [{ id: CHILD }, { id: CHILD, ended: "completed" }]);
  });

  test("a turn/completed that corrects an earlier end sends the event again", () => {
    const t = tracker();
    both(t.read, activity("started"));
    both(t.read, activity("completed"));
    t.read("turn/completed", { threadId: CHILD, turn: childTurn("child-turn-1", "failed") });
    assert.deepEqual(t.children.records(), [{ id: CHILD, ended: "failed" }]);
    assert.deepEqual(t.events, [{ id: CHILD }, { id: CHILD, ended: "completed" }, { id: CHILD, ended: "failed" }]);
  });

  test("an agent state notFound ends the child as stopped", () => {
    const t = tracker();
    both(t.read, activity("started"));
    // The wait item starts with no states, and its completion carries the child's.
    const wait = { type: "collabAgentToolCall", id: "call_wait", tool: "wait", senderThreadId: PARENT, receiverThreadIds: [CHILD], prompt: null, model: null, reasoningEffort: null };
    t.read("item/started", { threadId: PARENT, turnId: TURN, item: { ...wait, status: "inProgress", agentsStates: {} } });
    assert.equal(t.children.holds(), true);
    assert.equal(t.read("item/completed", { threadId: PARENT, turnId: TURN, item: { ...wait, status: "completed", agentsStates: { [CHILD]: { status: "notFound", message: null } } } }), true);
    assert.equal(t.children.holds(), false);
    assert.deepEqual(t.children.records(), [{ id: CHILD, ended: "stopped" }]);
  });

  test("a late subAgentActivity started of the parent's earlier turn starts no child", () => {
    const t = tracker();
    both(t.read, activity("started"), EARLIER);
    t.read("turn/started", { threadId: CHILD, turn: { ...childTurn("child-turn-1", "inProgress"), rootTurnId: EARLIER } });
    assert.equal(t.children.holds(), false);
    assert.deepEqual(t.children.records(), []);
    assert.deepEqual(t.events, []);
  });

  test("a late item of the parent's earlier turn changes neither the step's text nor its history", () => {
    const tally = newTally();
    const history: Omit<HistoryEntry, "at">[] = [];
    const ids = { threadId: PARENT, turnId: TURN, child: () => false };
    const said = (turnId: string, text: string) => ({ threadId: PARENT, turnId, item: { type: "agentMessage", id: `msg_${turnId}`, text, phase: "final_answer", memoryCitation: null } });
    tallyNotification("item/completed", said(TURN, "This turn's answer."), tally, ids, (entry) => history.push(entry), {});
    tallyNotification("item/completed", said(EARLIER, "The earlier turn's answer."), tally, ids, (entry) => history.push(entry), {});
    assert.equal(tally.text, "This turn's answer.");
    assert.deepEqual(
      history.map((entry) => entry.text),
      ["This turn's answer."],
    );
  });
});
