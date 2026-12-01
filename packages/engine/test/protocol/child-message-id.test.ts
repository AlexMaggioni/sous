// The id of a child's message to its parent (DESIGN "The queue", "Children"). It is keyed by the
// child, the row and the event, so a failure or a question on the row of an earlier done report is a
// message of its own, and the queue, which keeps one message per id, drops none of them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ChildLine } from "../../src/protocol/calls.js";
import { childMessage } from "../../src/protocol/children.js";

const LEAD = { scope: "run-a", key: "lead", label: "lead" };
const FIX_ADD: ChildLine = { name: "fix-add", parent: LEAD, turn: 2, prompt: "Fix add.", model: "haiku" };

describe("a child's message id", () => {
  it("differs by event on the same row, and stays the same for the same row and event", () => {
    const done = childMessage(FIX_ADD, { event: "done", result: "Fixed." }, 4);
    const failed = childMessage(FIX_ADD, { event: "failed", reason: "the run's cap of 3 calls" }, 4);
    const asked = childMessage(FIX_ADD, { event: "asked" }, 4);
    assert.equal(new Set([done.id, failed.id, asked.id]).size, 3, "each event on row 4 has its own id");
    assert.equal(childMessage(FIX_ADD, { event: "done" }, 4).id, done.id, "a replayed done on row 4 keeps its id");
    assert.equal(childMessage(FIX_ADD, { event: "failed", reason: "another reason" }, 4).id, failed.id, "the reason is not in the id");
  });
});
