// The clock (triggers design 4.2): one delivery per matching minute, with the id
// <trigger>@<minute in ISO>, the kind tick and no item. After a gap only the latest missed minute
// fires, once, and a trigger fires first at its next minute after it was turned on. The file runs
// in Toronto time, so the change of hour in spring and fall is known. Node reads TZ again when it
// changes, and nothing here makes a Date before this line.

process.env.TZ = "America/Toronto";

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const MINUTE = 60_000;

const FILE = (cron: string) => `triggers:
  nightly:
    clock: "${cron}"
    workflow: update-deps
`;

/** A part with one clock trigger of the cron line, turned on at `on`. */
async function turnedOn(cron: string, on: Date) {
  const s = await setup(triggersPart, FILE(cron), on);
  const answer = await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
  assert.deepEqual(answer, { status: 200, json: { names: ["nightly"] } });
  return s;
}

/** Ticks the part at each time, in order, then waits for every request it started. */
async function tickAt(s: Awaited<ReturnType<typeof setup>>, times: Date[]): Promise<string[]> {
  for (const time of times) {
    s.clock.now = time;
    await s.part.tick!();
  }
  await s.part.stop();
  return s.engine.starts.map((start) => start.tags!["sous.delivery"]!);
}

/** Every minute from `from` to `to`, both in, at `second` seconds past each. */
function everyMinute(from: Date, to: Date, second = 0): Date[] {
  const times: Date[] = [];
  for (let at = from.getTime() + second * 1000; at <= to.getTime(); at += MINUTE) times.push(new Date(at));
  return times;
}

test("a clock trigger fires once per matching minute, with a tick and the run of design 4.5", async () => {
  const s = await turnedOn("* * * * *", new Date(2027, 0, 4, 10, 0, 30));
  try {
    const ids = await tickAt(s, [new Date(2027, 0, 4, 10, 0, 45), new Date(2027, 0, 4, 10, 1, 0), new Date(2027, 0, 4, 10, 1, 30), new Date(2027, 0, 4, 10, 1, 59), new Date(2027, 0, 4, 10, 2, 5)]);
    assert.deepEqual(ids, [`nightly@${new Date(2027, 0, 4, 10, 1).toISOString()}`, `nightly@${new Date(2027, 0, 4, 10, 2).toISOString()}`]);
    const first = s.engine.starts[0]!;
    const tick = JSON.parse(first.files![0]!.text) as Record<string, unknown>;
    assert.deepEqual(tick, { id: ids[0], source: "clock", kind: "tick", at: new Date(2027, 0, 4, 10, 1).toISOString(), raw: null });
    assert.deepEqual(first, {
      project: s.project,
      workflow: "update-deps",
      inputs: {},
      from: { remote: "origin" },
      handsOff: true,
      files: [{ name: "event.json", text: first.files![0]!.text, about: "The delivery that started this run." }],
      tags: { "sous.trigger": `${s.hash}#nightly`, "sous.delivery": ids[0] },
      title: "nightly",
    });
    const log = await s.log();
    assert.deepEqual(
      log.map((line) => [line.trigger, line.outcome, line.delivery, line.run]),
      [
        ["nightly", "started", ids[0], "run-1"],
        ["nightly", "started", ids[1], "run-2"],
      ],
    );
  } finally {
    await s.close();
  }
});

test("after a gap only the latest missed minute fires, once", async () => {
  const s = await turnedOn("*/5 * * * *", new Date(2027, 0, 4, 10, 0, 30));
  try {
    const ids = await tickAt(s, [new Date(2027, 0, 4, 10, 31, 10), new Date(2027, 0, 4, 10, 31, 50), new Date(2027, 0, 4, 10, 34, 59)]);
    assert.deepEqual(ids, [`nightly@${new Date(2027, 0, 4, 10, 30).toISOString()}`]);
  } finally {
    await s.close();
  }
});

test("a trigger never fires for a minute before it was turned on", async () => {
  const s = await turnedOn("0 3 * * *", new Date(2027, 0, 4, 3, 0, 20));
  try {
    const ids = await tickAt(s, [new Date(2027, 0, 4, 3, 0, 40), new Date(2027, 0, 4, 9, 0), new Date(2027, 0, 5, 2, 59, 59), new Date(2027, 0, 5, 3, 0, 1)]);
    assert.deepEqual(ids, [`nightly@${new Date(2027, 0, 5, 3, 0).toISOString()}`]);
  } finally {
    await s.close();
  }
});

test("in the fall the repeated hour fires twice, once per real minute", async () => {
  const s = await turnedOn("30 * * * *", new Date(2026, 10, 1, 0, 0));
  try {
    const from = new Date(2026, 10, 1, 0, 0);
    const ids = await tickAt(s, everyMinute(from, new Date(from.getTime() + 4 * 60 * MINUTE), 10));
    // 00:30 EDT, 01:30 EDT, 01:30 EST and 02:30 EST, four real hours after midnight.
    const minutes = [0, 1, 2, 3].map((hour) => new Date(from.getTime() + hour * 60 * MINUTE + 30 * MINUTE).toISOString());
    assert.deepEqual(ids, minutes.map((minute) => `nightly@${minute}`));
    assert.equal(new Set(ids).size, 4);
  } finally {
    await s.close();
  }
});

test("in the spring the skipped hour never fires", async () => {
  const s = await turnedOn("30 * * * *", new Date(2027, 2, 14, 0, 0));
  try {
    const from = new Date(2027, 2, 14, 0, 0);
    const ids = await tickAt(s, everyMinute(from, new Date(2027, 2, 14, 4, 0), 10));
    // 2:30 does not exist on this day: 00:30, 01:30 and 03:30 fire.
    assert.deepEqual(ids, [new Date(2027, 2, 14, 0, 30), new Date(2027, 2, 14, 1, 30), new Date(2027, 2, 14, 3, 30)].map((minute) => `nightly@${minute.toISOString()}`));
  } finally {
    await s.close();
  }
});

test("a trigger that is off never fires", async () => {
  const s = await setup(triggersPart, FILE("* * * * *"), new Date(2027, 0, 4, 10, 0, 30));
  try {
    const ids = await tickAt(s, [new Date(2027, 0, 4, 10, 1, 0), new Date(2027, 0, 4, 10, 5, 0)]);
    assert.deepEqual(ids, []);
  } finally {
    await s.close();
  }
});
