// While a trigger's connector call is under way, the polls that come due start no call and wait
// in no queue: once the held call ends, the next call starts only at the next due tick.

import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { calls, scriptedFile, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

test("a held call, once released, leaves no extra start behind it", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "held" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["held"]);
    await writeFile(join(dir, "hold-held"), "");
    await tickAt(s, at(0));
    await until(() => startsOf(dir, "held") === 1, "the first call");
    for (const second of [10, 20, 30, 40]) await tickAt(s, at(second));
    await rm(join(dir, "hold-held"));
    await until(async () => (await s.log()).length === 1, "the held call's baseline");
    // stop waits for every poll the ticks started, so a queued one would have run by now.
    await s.part.stop!();
    assert.deepEqual(calls(dir).map((call) => call.event), ["start", "end"]);
  } finally {
    await rm(join(dir, "hold-held"), { force: true });
    await s.close();
  }
});
