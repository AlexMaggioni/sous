// A trigger turned off while its poll is under way starts nothing from that poll's answer, and
// saves no cursor (triggers design 4.2: a trigger that is off takes no delivery). Turned off and on
// again during the call, it is a new trigger, and the old call's answer starts nothing either.

import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { calls, scriptedFile, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;
const delivery = { id: "new-1", source: "scripted", kind: "opened", at: T0.toISOString(), raw: null };

/** Turns the trigger on, lets its baseline end, and holds its second call with a delivery to give. */
async function holdSecondCall(s: Setup, dir: string): Promise<void> {
  await turnOn(s, ["gone"]);
  await tickAt(s, at(0));
  await until(async () => (await s.log()).length === 1, "the baseline");
  await writeFile(join(dir, "deliveries-gone.json"), JSON.stringify([delivery]));
  await writeFile(join(dir, "hold-gone"), "");
  await tickAt(s, at(10));
  await until(() => startsOf(dir, "gone") === 2, "the second call");
}

/** Lets the held call end, and waits for the part to take its answer: stop waits for the polls under way. */
async function release(s: Setup, dir: string): Promise<void> {
  await rm(join(dir, "hold-gone"));
  await until(() => calls(dir).filter((call) => call.event === "end").length === 2, "the second call's end");
  await s.part.stop!();
}

/** The cursor in the trigger's state file. */
async function cursorOf(s: Setup): Promise<unknown> {
  const state = JSON.parse(await readFile(join(s.home, "triggers", "state", `${s.hash}-gone.json`), "utf8")) as { cursor?: unknown };
  return state.cursor;
}

test("a trigger turned off during its poll starts no run from the poll's answer and saves no cursor", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "gone" }]), T0);
  await s.secrets(secrets);
  try {
    await holdSecondCall(s, dir);
    assert.deepEqual(await s.call("POST", ["off"], { body: { project: s.project, names: ["gone"] } }), { status: 200, json: { names: ["gone"] } });
    await release(s, dir);
    assert.equal(s.engine.starts.length, 0);
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["baseline"]);
    assert.equal(await cursorOf(s), "1");
  } finally {
    await rm(join(dir, "hold-gone"), { force: true });
    await s.close();
  }
});

test("a trigger turned off and on again during its poll starts no run from the old poll's answer", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "gone" }]), T0);
  await s.secrets(secrets);
  try {
    await holdSecondCall(s, dir);
    await s.call("POST", ["off"], { body: { project: s.project, names: ["gone"] } });
    s.clock.now = at(15);
    await turnOn(s, ["gone"]);
    await release(s, dir);
    assert.equal(s.engine.starts.length, 0);
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["baseline"]);
    assert.equal(await cursorOf(s), "1");
  } finally {
    await rm(join(dir, "hold-gone"), { force: true });
    await s.close();
  }
});
