// A poll that fails after its trigger was turned off is dropped in silence: no error line, no
// failure counted, no notification (triggers design 4.2: a trigger that is off takes nothing).

import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { calls, scriptedFile, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

test("a poll that fails after its trigger turned off logs nothing and counts no failure", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "quiet" }]), T0);
  await s.secrets(`SCRIPTED_TOKEN=${TOKEN}\n`);
  try {
    await turnOn(s, ["quiet"]);
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the baseline");
    await writeFile(join(dir, "hold-quiet"), "");
    await writeFile(join(dir, "fail-quiet"), "The service is down.");
    await tickAt(s, at(10));
    await until(() => startsOf(dir, "quiet") === 2, "the second call");
    await s.call("POST", ["off"], { body: { project: s.project, names: ["quiet"] } });
    await rm(join(dir, "hold-quiet"));
    await until(() => calls(dir).filter((call) => call.event === "end").length === 2, "the second call's end");
    await s.part.stop!();
    assert.deepEqual((await s.log()).map((line) => line.outcome), ["baseline"]);
    const state = JSON.parse(await readFile(join(s.home, "triggers", "state", `${s.hash}-quiet.json`), "utf8")) as { failures?: number };
    assert.equal(state.failures, undefined);
    assert.equal(s.engine.notifications.length, 0);
  } finally {
    await rm(join(dir, "hold-quiet"), { force: true });
    await s.close();
  }
});
