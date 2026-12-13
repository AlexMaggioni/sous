// A trigger whose state file does not read fails its poll with one error line, and tries again
// after 30 seconds, not every tick in silence. Once the file reads, the trigger polls again.

import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { scriptedFile, settle, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

test("a state file that does not read logs one error, and the trigger tries again after 30 s", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "broken" }]), T0);
  await s.secrets(secrets);
  const state = join(s.home, "triggers", "state", `${s.hash}-broken.json`);
  try {
    await turnOn(s, ["broken"]);
    await mkdir(join(s.home, "triggers", "state"), { recursive: true });
    await writeFile(state, "{ not json");
    for (let second = 0; second < 30; second += 1) await tickAt(s, at(second));
    await settle();
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["error"]);
    assert.equal(lines[0]!.at, at(0).toISOString());
    assert.match(String(lines[0]!.why), /state/);
    assert.equal(startsOf(dir, "broken"), 0);

    await rm(state);
    await tickAt(s, at(30));
    await until(async () => (await s.log()).length === 2, "the poll after the file reads");
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["error", "baseline"]);
  } finally {
    await s.close();
  }
});
