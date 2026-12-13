// A trigger the file no longer names stays on (triggers design 3.4 and choice 41). The tick skips
// it while the file lacks it, and it fires again once the file names it again. Only off removes it
// from on.json.

import assert from "node:assert/strict";
import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";

const BOTH = `triggers:
  a:
    clock: "* * * * *"
    workflow: update-deps
  b:
    clock: "* * * * *"
    workflow: update-deps
`;

const ON = new Date("2027-01-04T10:00:30.000Z");

/** The minute `minutes` after 10:00 on the test's day, plus `seconds`. */
const at = (minutes: number, seconds = 5) => new Date(Date.parse("2027-01-04T10:00:00.000Z") + minutes * 60_000 + seconds * 1000);

/** The triggers in on.json, sorted. */
async function onNames(s: Setup): Promise<string[]> {
  const entries = JSON.parse(await readFile(join(s.home, "triggers", "on.json"), "utf8")) as Array<{ trigger: string }>;
  return entries.map((entry) => entry.trigger).sort();
}

/** Ticks the part once at `time`, and waits for the run requests that tick started. */
async function tickAt(s: Setup, time: Date): Promise<void> {
  s.clock.now = time;
  await s.part.tick!();
  await new Promise((done) => setTimeout(done, 0));
}

/** The delivery ids of the runs asked for, after every request settled. */
async function asked(s: Setup): Promise<string[]> {
  await s.part.stop();
  return s.engine.starts.map((start) => start.tags!["sous.delivery"]!);
}

test("a trigger whose file is away for a tick stays on and fires again when the file comes back", async () => {
  const s = await setup(triggersPart, BOTH, ON);
  try {
    await s.call("POST", ["on"], { body: { project: s.project, names: ["a"] } });
    const file = join(s.project, ".sous", "triggers.yaml");
    await tickAt(s, at(1));
    await rename(file, `${file}.away`);
    await tickAt(s, at(2));
    assert.deepEqual(await onNames(s), ["a"], "a missing file turns nothing off");
    await rename(`${file}.away`, file);
    await tickAt(s, at(3));
    assert.deepEqual(await asked(s), [`a@${at(1, 0).toISOString()}`, `a@${at(3, 0).toISOString()}`]);
  } finally {
    await s.close();
  }
});

test("a trigger a half-saved file leaves out stays on and fires again when the file names it", async () => {
  const s = await setup(triggersPart, BOTH, ON);
  try {
    await s.call("POST", ["on"], { body: { project: s.project, all: true } });
    await tickAt(s, at(1));
    await s.write(BOTH.slice(0, BOTH.indexOf("  b:")));
    await tickAt(s, at(2));
    assert.deepEqual(await onNames(s), ["a", "b"], "a file that names fewer triggers turns nothing off");
    await s.write(BOTH);
    await tickAt(s, at(3));
    const ids = (await asked(s)).sort();
    assert.deepEqual(ids, [`a@${at(1, 0).toISOString()}`, `a@${at(2, 0).toISOString()}`, `a@${at(3, 0).toISOString()}`, `b@${at(1, 0).toISOString()}`, `b@${at(3, 0).toISOString()}`].sort());
  } finally {
    await s.close();
  }
});
