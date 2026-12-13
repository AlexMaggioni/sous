// A state file that stops reading while a poll's call is under way gives the same one error line,
// after the call, as a state file that does not read before it.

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

for (const how of ["answers", "fails"] as const) {
  test(`a state file that stops reading during a call that ${how} logs one error line about the state`, async () => {
    const dir = tempFolder();
    const s = await setup(triggersPart, scriptedFile(dir, [{ name: "late" }]), T0);
    await s.secrets(`SCRIPTED_TOKEN=${TOKEN}\n`);
    const state = join(s.home, "triggers", "state", `${s.hash}-late.json`);
    try {
      await turnOn(s, ["late"]);
      await tickAt(s, at(0));
      await until(async () => (await s.log()).length === 1, "the baseline");
      await writeFile(join(dir, "hold-late"), "");
      if (how === "fails") await writeFile(join(dir, "fail-late"), "The service is down.");
      await tickAt(s, at(10));
      await until(() => startsOf(dir, "late") === 2, "the second call");
      await writeFile(state, "{ not json");
      await rm(join(dir, "hold-late"));
      await until(() => calls(dir).filter((call) => call.event === "end").length === 2, "the second call's end");
      await s.part.stop!();
      const lines = await s.log();
      assert.deepEqual(lines.map((line) => line.outcome), ["baseline", "error"]);
      assert.match(String(lines[1]!.why), /could not read or write the trigger's state/);
    } finally {
      await rm(join(dir, "hold-late"), { force: true });
      await s.close();
    }
  });
}
