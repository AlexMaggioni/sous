// The cursor belongs to the connector and its settings by their meaning: the same settings with
// their keys in another order, at any depth, keep the cursor, so no new baseline skips events.

import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { scriptedFile, settle, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

test("settings whose keys only change order keep the cursor, and the next poll's delivery starts a run", async () => {
  const dir = tempFolder();
  const before = scriptedFile(dir, [{ name: "steady", settings: { labels: { first: "a", second: "b" }, limit: 5 } }]);
  const after = scriptedFile(dir, [{ name: "steady", settings: { limit: 5, labels: { second: "b", first: "a" } } }]);
  assert.notEqual(after, before);
  const s = await setup(triggersPart, before, T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["steady"]);
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the baseline");
    await settle();
    await s.write(after);
    await writeFile(join(dir, "deliveries-steady.json"), JSON.stringify([{ id: "new-1", source: "scripted", kind: "opened", at: T0.toISOString(), raw: null }]));
    await tickAt(s, at(10));
    await until(async () => (await s.log()).length === 2, "the second poll");
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["baseline", "started"]);
  } finally {
    await s.close();
  }
});
