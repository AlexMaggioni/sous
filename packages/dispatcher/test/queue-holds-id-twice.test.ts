// A queue that holds one id twice, as a queue file edited by hand or restored badly may, begins
// that id once in a look.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher, type Entry } from "../src/index.js";
import { memoryQueue } from "./helpers/memory-queue.js";

const a: Entry = { id: "a", groups: [{ name: "project:/p", cap: 5 }], at: "2026-12-13T10:00:00.000Z" };

test("a look begins an id the queue holds twice only once", async () => {
  const begun: string[] = [];
  const dispatcher = createDispatcher({
    queue: memoryQueue([a, a]),
    working: () => 0,
    begin: (id) => {
      begun.push(id);
      return new Promise<void>(() => {});
    },
  });
  await dispatcher.look();
  assert.deepEqual(begun, ["a"]);
});
