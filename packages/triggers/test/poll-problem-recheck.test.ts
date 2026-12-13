// A connector folder with a problem is checked again every minute at most, whatever the trigger's
// poll, so a folder fixed a minute ago polls without waiting a whole hour.

import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { SCRIPTED, scriptedFile, settle, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

test("a trigger that polls every hour checks its fixed connector folder again within a minute", async () => {
  const dir = tempFolder();
  const folder = join(dir, "connector");
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "hourly", connector: folder, poll: "1h" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["hourly"]);
    await tickAt(s, at(0));
    await settle();
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["problem"]);

    await cp(SCRIPTED, folder, { recursive: true });
    await tickAt(s, at(59));
    await settle();
    assert.equal(startsOf(dir, "hourly"), 0, "no check before the minute");
    await tickAt(s, at(60));
    await until(async () => (await s.log()).length === 2, "the poll after the folder reads");
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["problem", "baseline"]);
  } finally {
    await s.close();
  }
});
