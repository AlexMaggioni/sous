// A failed poll (triggers design 6.1): it is logged as error with the connector's sentence, tried
// again after 30 seconds, then 1, 2, 4 and up to 30 minutes, and three failures in a row send one
// desktop notification, and another only after a success. A secret value in a connector's sentence
// reaches the log as ***, and a secret the file lacks fails the poll by its name.

import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { scriptedFile, settle, startsOf, tickAt, TOKEN, turnOn, until } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

/** The seconds a poll waits after its n-th failure in a row, n from 1: 30 s doubled each time, at most 30 minutes. */
const retryAfter = (n: number) => Math.min(30 * 2 ** (n - 1), 30 * 60);

/** Ticks one second before `second`, where nothing should start, then at it, and gives the line its poll logged. */
async function pollAt(s: Setup, dir: string, second: number): Promise<Record<string, unknown>> {
  const before = (await s.log()).length;
  const started = startsOf(dir, "flaky");
  await tickAt(s, at(second - 1));
  await settle();
  assert.equal(startsOf(dir, "flaky"), started, `no poll before ${second} s`);
  await tickAt(s, at(second));
  await until(async () => (await s.log()).length === before + 1, `the poll at ${second} s`);
  const line = (await s.log())[before]!;
  assert.equal(line.at, at(second).toISOString());
  return line;
}

test("a failed poll is tried again after 30 s, then 1, 2, 4 and up to 30 minutes, with one notification per three failures in a row", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "flaky" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["flaky"]);
    await writeFile(join(dir, "fail-flaky"), "The service refused the token {token}.");
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the first failure");
    let second = 0;
    const notified: number[] = [];
    for (let failure = 1; failure <= 8; failure += 1) {
      if (failure > 1) {
        second += retryAfter(failure - 1);
        const line = await pollAt(s, dir, second);
        assert.equal(line.outcome, "error");
      }
      notified.push(s.engine.notifications.length);
    }
    // 30 s, 1, 2, 4, 8 and 16 minutes, then the cap of 30 minutes.
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(retryAfter), [30, 60, 120, 240, 480, 960, 1800]);
    assert.deepEqual(notified, [0, 0, 1, 1, 1, 1, 1, 1]);
    assert.match(s.engine.notifications[0]!.text, /flaky/);
    for (const note of s.engine.notifications) assert.ok(!`${note.title} ${note.text}`.includes(TOKEN), "no notification holds the token");

    // A success ends the run of failures. The trigger had no cursor yet, so it is the baseline.
    await rm(join(dir, "fail-flaky"));
    second += retryAfter(8);
    assert.equal((await pollAt(s, dir, second)).outcome, "baseline");
    assert.equal(s.engine.notifications.length, 1);

    // Three new failures in a row send the second notification, the polls 10 s apart at first.
    await writeFile(join(dir, "fail-flaky"), "The service is down.");
    second += 10;
    await pollAt(s, dir, second);
    second += retryAfter(1);
    await pollAt(s, dir, second);
    assert.equal(s.engine.notifications.length, 1);
    second += retryAfter(2);
    await pollAt(s, dir, second);
    assert.equal(s.engine.notifications.length, 2);
  } finally {
    await s.close();
  }
});

test("a connector's sentence that holds a secret value reaches the log with *** in its place", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "flaky" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["flaky"]);
    await writeFile(join(dir, "fail-flaky"), "The service refused the token {token}, and {token} again.");
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the failure");
    const [line] = await s.log();
    assert.equal(line!.outcome, "error");
    assert.match(String(line!.why), /The service refused the token \*\*\*, and \*\*\* again\./);
    assert.ok(!JSON.stringify(line).includes(TOKEN));
  } finally {
    await s.close();
  }
});

test("a secret the secrets file lacks fails the poll with its name and the file, and no value", async () => {
  const dir = tempFolder();
  const yaml = scriptedFile(dir, [{ name: "flaky", secrets: ["SCRIPTED_TOKEN", "MISSING_TOKEN"] }]);
  const s = await setup(triggersPart, yaml, T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["flaky"]);
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the failure");
    const [line] = await s.log();
    assert.equal(line!.outcome, "error");
    assert.ok(String(line!.why).includes("MISSING_TOKEN"), String(line!.why));
    assert.ok(String(line!.why).includes(join(s.home, "secrets.env")), String(line!.why));
    assert.ok(!JSON.stringify(line).includes(TOKEN));
    await settle();
    assert.equal(startsOf(dir, "flaky"), 0);
  } finally {
    await s.close();
  }
});
