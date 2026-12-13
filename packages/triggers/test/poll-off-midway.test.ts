// A trigger turned off while its poll's deliveries are being taken takes no more of them, and saves
// no cursor, so the deliveries it did not take are not lost behind a cursor that moved past them.

import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { scriptedFile, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const delivery = (id: string) => ({ id, source: "scripted", kind: "opened", at: T0.toISOString(), raw: null });

test("a trigger turned off during its first run request takes none of the poll's later deliveries", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "midway" }]), T0);
  await s.secrets(`SCRIPTED_TOKEN=${TOKEN}\n`);
  let open = () => {};
  const gate = new Promise<void>((resolve) => (open = resolve));
  s.engine.answer = async (_start, index) => {
    await gate;
    return { status: 200, json: { id: `run-${index + 1}` } };
  };
  try {
    await turnOn(s, ["midway"]);
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the baseline");
    await writeFile(join(dir, "deliveries-midway.json"), JSON.stringify([delivery("one"), delivery("two"), delivery("three")]));
    await tickAt(s, at(10));
    await until(() => s.engine.starts.length === 1, "the first run request");
    await s.call("POST", ["off"], { body: { project: s.project, names: ["midway"] } });
    open();
    await s.part.stop!();
    assert.equal(s.engine.starts.length, 1);
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["baseline", "started"]);
    const state = JSON.parse(await readFile(join(s.home, "triggers", "state", `${s.hash}-midway.json`), "utf8")) as { cursor?: string };
    assert.equal(state.cursor, "1");
  } finally {
    open();
    await s.close();
  }
});
