// The queue's rules, with no files: which messages wait for a session and in what order, one
// message per recipient of a say, and the note block that delivers them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionRef } from "../../src/protocol/calls.js";
import { noteOfDeliveries, perRecipient, toDeliveries, undelivered, type QueuedMessage } from "../../src/protocol/queue.js";
import { WORDS } from "../../src/protocol/words.js";

const REV: SessionRef = { scope: "run-q", key: "rev", label: "rev" };
const LEAD: SessionRef = { scope: "run-q", key: "lead", label: "lead" };
const OTHER: SessionRef = { scope: "run-q-nested1", key: "rev", label: "rev" };

/** A message to `to` with this id, order and sender. */
const message = (id: string, order: number, from: QueuedMessage["from"], to: SessionRef = REV): QueuedMessage => ({ id, from, to, text: `text of ${id}`, order });

describe("the queue's rules", () => {
  it("delivers the person's messages first, then the others by their order", () => {
    const stored = [
      message("a", 0, { kind: "agent", session: LEAD }),
      message("p1", 1, { kind: "person" }),
      message("c", 2, { kind: "child", session: LEAD, event: "done" }),
      message("elsewhere", 3, { kind: "person" }, OTHER),
      message("p2", 4, { kind: "person" }),
      message("b", 5, { kind: "agent", session: LEAD }),
    ];
    // The store keeps them in any order. The rule orders them.
    const shuffled = [stored[5]!, stored[2]!, stored[4]!, stored[0]!, stored[3]!, stored[1]!];
    assert.deepEqual(
      undelivered(shuffled, new Set(), REV).map((one) => one.id),
      ["p1", "p2", "a", "c", "b"],
    );
  });

  it("a say to two labels makes one message for each, each with its own order", () => {
    const made = perRecipient({ id: "say-1", from: { kind: "agent", session: LEAD }, to: [REV, OTHER], text: "Look at the API." }, 7);
    assert.equal(made.length, 2);
    assert.deepEqual(
      made.map(({ to, order, text, from }) => ({ to, order, text, from })),
      [
        { to: REV, order: 7, text: "Look at the API.", from: { kind: "agent", session: LEAD } },
        { to: OTHER, order: 8, text: "Look at the API.", from: { kind: "agent", session: LEAD } },
      ],
    );
    assert.equal(new Set(made.map((one) => one.id)).size, 2, "each message has an id of its own");
    assert.deepEqual(perRecipient({ id: "say-2", from: { kind: "person" }, to: [REV], text: "Hi." }, 0).map((one) => one.id), ["say-2"], "a message to one recipient keeps its id");
  });

  it("a delivered message is not delivered again", () => {
    const stored = [message("a", 0, { kind: "person" }), message("b", 1, { kind: "agent", session: LEAD })];
    assert.deepEqual(undelivered(stored, new Set(["a"]), REV).map((one) => one.id), ["b"]);
    assert.deepEqual(undelivered(stored, new Set(["a", "b"]), REV), []);
  });

  it("the note block names each message's sender and keeps its text as written", () => {
    const text = "  Two lines,\nwith spaces kept.  ";
    const stored = [
      { ...message("a", 0, { kind: "agent", session: LEAD, subagent: "sub-1" }), text },
      { ...message("p", 1, { kind: "person" }), text: "Check the tests too." },
    ];
    const deliveries = toDeliveries(undelivered(stored, new Set(), REV));
    assert.deepEqual(deliveries, [
      { id: "p", from: { kind: "person" }, text: "Check the tests too.", order: 1 },
      { id: "a", from: { kind: "agent", session: LEAD, subagent: "sub-1" }, text, order: 0 },
    ]);
    assert.equal(noteOfDeliveries(deliveries), [WORDS.messages, "", `From ${WORDS.person}:`, "Check the tests too.", "", "From lead:", text].join("\n"));
    assert.equal(noteOfDeliveries([]), undefined, "no messages make no note");
  });
});
