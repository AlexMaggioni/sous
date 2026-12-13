// The daily look for old work items (triggers design 5, choice 42). The tick starts the look and
// returns without waiting for it, and a delivery's answer never waits for it either. Only stop
// waits for the look to end.

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { DAY, items, keyOf, send, within } from "./helpers/items.js";

/** Settles with "done" when the promise settles first, else "held" after 2 seconds. */
async function within2s(promise: Promise<unknown>): Promise<"done" | "held"> {
  let timer: NodeJS.Timeout | undefined;
  const held = new Promise<"held">((done) => {
    timer = setTimeout(() => done("held"), 2000);
  });
  try {
    return await Promise.race([promise.then(() => "done" as const), held]);
  } finally {
    clearTimeout(timer);
  }
}

test("a look held on a slow status read holds up neither the tick nor a delivery's answer", async () => {
  await within(triggersPart, async (s) => {
    const start = s.clock.now;
    assert.equal((await send(s, "d-1", "tracker:A")).outcome, "started");
    s.engine.statuses.set("run-1", "done");
    let release!: () => void;
    const released = new Promise<void>((done) => {
      release = done;
    });
    let asked!: () => void;
    const reading = new Promise<void>((done) => {
      asked = done;
    });
    s.engine.beforeStatus = () => {
      asked();
      return released;
    };
    s.clock.now = new Date(start.getTime() + 31 * DAY);
    try {
      assert.equal(await within2s(s.part.tick!()), "done", "the tick returns while the look waits on run-1's status");
      await reading;
      assert.equal(await within2s(send(s, "d-2", "tracker:B")), "done", "a delivery is answered while the look waits");
      assert.equal(s.engine.starts.length, 2);
      assert.deepEqual(Object.keys((await items(s))?.[keyOf(s)] ?? {}).sort(), ["tracker:A", "tracker:B"], "the look has not dropped tracker:A yet");
    } finally {
      // A failed check above still lets the look end, so closing the part does not wait forever.
      release();
    }
    await s.part.stop();
    assert.deepEqual(Object.keys((await items(s))?.[keyOf(s)] ?? {}), ["tracker:B"], "stop waits for the look, which drops tracker:A");
  });
});
