// The failures in a row belong to the time the trigger turned on: turned off and on again, a
// trigger counts its failures from none, and notifies only after three new ones.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { scriptedFile, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

/** Ticks at `second` and waits for the poll's line, the log's `count`-th. */
async function failAt(s: Setup, second: number, count: number): Promise<void> {
  await tickAt(s, at(second));
  await until(async () => (await s.log()).length === count, `failure ${count}`);
}

test("a trigger turned off and on again counts its failures from none", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "shaky" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["shaky"]);
    await writeFile(join(dir, "fail-shaky"), "The service is down.");
    await failAt(s, 0, 1);
    await failAt(s, 30, 2);
    await s.call("POST", ["off"], { body: { project: s.project, names: ["shaky"] } });
    s.clock.now = at(40);
    await turnOn(s, ["shaky"]);
    // The first and second failures after the trigger turned on again send nothing.
    await failAt(s, 40, 3);
    assert.equal(s.engine.notifications.length, 0);
    await failAt(s, 70, 4);
    assert.equal(s.engine.notifications.length, 0);
    // The third does.
    await failAt(s, 130, 5);
    assert.equal(s.engine.notifications.length, 1);
    assert.match(s.engine.notifications[0]!.text, /failed 3 polls in a row/);
  } finally {
    await s.close();
  }
});
