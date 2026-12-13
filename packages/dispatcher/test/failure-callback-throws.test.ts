// A failure callback that throws neither escapes as an unhandled rejection nor stops the look that
// follows a failed begin.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher, type Entry } from "../src/index.js";
import { memoryQueue } from "./helpers/memory-queue.js";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const entry = (id: string): Entry => ({ id, groups: [{ name: "project:/p", cap: 1 }], at: "2026-12-13T10:00:00.000Z" });

test("a failure callback that throws still lets the look after a rejected begin run", async () => {
  const escaped: unknown[] = [];
  const hear = (reason: unknown) => escaped.push(reason);
  process.on("unhandledRejection", hear);
  try {
    const begun: string[] = [];
    const rejects = new Map<string, (error: unknown) => void>();
    const dispatcher = createDispatcher({
      queue: memoryQueue([entry("a"), entry("b")]),
      working: () => 0,
      begin(id) {
        begun.push(id);
        return new Promise<void>((_resolve, reject) => rejects.set(id, reject));
      },
      onFailure() {
        throw new Error("the status event could not be written");
      },
    });
    await dispatcher.look();
    assert.deepEqual(begun, ["a"]);
    rejects.get("a")?.(new Error("the fetch failed"));
    await settle();
    await settle();
    assert.deepEqual(begun, ["a", "b"], "the look after a's failure began b");
    assert.deepEqual(escaped, []);
  } finally {
    process.off("unhandledRejection", hear);
  }
});
