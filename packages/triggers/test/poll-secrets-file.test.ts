// A poll whose secrets.env cannot be read fails as a failed poll does: an error line with the
// reader's sentence, which names the file, and the usual count of failures in a row.

import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { scriptedFile, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

/** Ticks at `second` and waits for the log's `count`-th line. */
async function pollAt(s: Setup, second: number, count: number): Promise<Record<string, unknown>> {
  await tickAt(s, at(second));
  await until(async () => (await s.log()).length === count, `line ${count}`);
  return (await s.log())[count - 1]!;
}

test("a secrets.env that cannot be read fails the poll with an error line that names the file, counted as a failure", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "locked" }]), T0);
  const file = join(s.home, "secrets.env");
  try {
    await turnOn(s, ["locked"]);
    // A folder where the file should be cannot be read as a file.
    await mkdir(file, { recursive: true });
    const first = await pollAt(s, 0, 1);
    assert.equal(first.outcome, "error");
    assert.ok(String(first.why).includes(file), String(first.why));
    assert.match(String(first.why), /cannot be read/);
    assert.equal(startsOf(dir, "locked"), 0);
    // Tried again after 30 s and 1 minute, and the third failure in a row notifies.
    await pollAt(s, 30, 2);
    assert.equal(s.engine.notifications.length, 0);
    await pollAt(s, 90, 3);
    assert.equal(s.engine.notifications.length, 1);

    await rm(file, { recursive: true });
    await s.secrets(`SCRIPTED_TOKEN=${TOKEN}\n`);
    assert.equal((await pollAt(s, 210, 4)).outcome, "baseline");
  } finally {
    await s.close();
  }
});
