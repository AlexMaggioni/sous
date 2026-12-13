// A connector trigger with poll polls on its own (triggers design 6.1): at its first tick after it
// turns on, then every poll after the last poll ended. Each trigger has one connector call at a
// time, a slow connector holds back only its own trigger, and stop() waits for a call under way.
// The scripted connector of test/fixtures/scripted runs each call, and the test steers it by files.

import assert from "node:assert/strict";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { calls, scriptedFile, settle, startsOf, tickAt, TOKEN, turnOn, until, SCRIPTED } from "./helpers/poll.js";
import { tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `SCRIPTED_TOKEN=${TOKEN}\n`;

/** The outcomes of the log's lines for one trigger, in order. */
const outcomes = (lines: Array<Record<string, unknown>>, name: string) => lines.filter((line) => line.trigger === name).map((line) => line.outcome);

test("two triggers poll at once, and each has one connector call at a time", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "alpha" }, { name: "beta" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["alpha", "beta"]);
    await writeFile(join(dir, "hold-alpha"), "");
    await writeFile(join(dir, "hold-beta"), "");
    await tickAt(s, at(0));
    await until(() => startsOf(dir, "alpha") === 1 && startsOf(dir, "beta") === 1, "both triggers' first calls");
    // Both calls are under way together. Their next polls come due, and neither starts a second.
    for (const second of [10, 20, 30]) await tickAt(s, at(second));
    await settle();
    assert.deepEqual(calls(dir).map((call) => `${call.name} ${call.event}`).sort(), ["alpha start", "beta start"]);

    await rm(join(dir, "hold-alpha"));
    await until(async () => outcomes(await s.log(), "alpha").length === 1, "alpha's baseline");
    await tickAt(s, at(40));
    await until(() => startsOf(dir, "alpha") === 2, "alpha's second call");
    assert.equal(startsOf(dir, "beta"), 1);
    await rm(join(dir, "hold-beta"));
    await s.part.stop();
    // Per trigger, each call ended before the next started.
    for (const name of ["alpha", "beta"]) {
      const own = calls(dir).filter((call) => call.name === name).map((call) => call.event);
      assert.deepEqual(own, own.map((_, index) => (index % 2 === 0 ? "start" : "end")), `${name}: ${own.join(", ")}`);
    }
  } finally {
    for (const name of ["alpha", "beta"]) await rm(join(dir, `hold-${name}`), { force: true });
    await s.close();
  }
});

test("a hung connector holds back only its own trigger", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "stuck" }, { name: "fine" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["stuck", "fine"]);
    await writeFile(join(dir, "hold-stuck"), "");
    // Each of fine's polls logs a line: the baseline, then started, then duplicate.
    await writeFile(join(dir, "deliveries-fine.json"), JSON.stringify([{ id: "one", source: "scripted", kind: "opened", at: T0.toISOString(), raw: null }]));
    for (let poll = 0; poll < 5; poll += 1) {
      await tickAt(s, at(poll * 10));
      await until(async () => outcomes(await s.log(), "fine").length === poll + 1, `fine's poll ${poll + 1}`);
    }
    assert.equal(startsOf(dir, "stuck"), 1);
    assert.equal(startsOf(dir, "fine"), 5);
    assert.deepEqual(outcomes(await s.log(), "fine"), ["baseline", "started", "duplicate", "duplicate", "duplicate"]);
    assert.deepEqual(outcomes(await s.log(), "stuck"), []);
  } finally {
    await rm(join(dir, "hold-stuck"), { force: true });
    await s.close();
  }
});

test("stop() waits for a connector call under way, and a tick after it starts nothing", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "slow" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["slow"]);
    await writeFile(join(dir, "hold-slow"), "");
    await tickAt(s, at(0));
    await until(() => startsOf(dir, "slow") === 1, "the call to start");
    let stopped = false;
    const stopping = s.part.stop().then(() => {
      stopped = true;
    });
    await settle();
    assert.equal(stopped, false);
    await rm(join(dir, "hold-slow"));
    await stopping;
    assert.deepEqual(outcomes(await s.log(), "slow"), ["baseline"]);

    await tickAt(s, at(60));
    await settle();
    assert.equal(startsOf(dir, "slow"), 1);
  } finally {
    await rm(join(dir, "hold-slow"), { force: true });
    await s.close();
  }
});

test("the first poll is a baseline: its deliveries start nothing, none is saved, and the log gets one baseline line", async () => {
  const dir = tempFolder();
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "fresh" }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["fresh"]);
    const delivery = (id: string) => ({ id, source: "scripted", kind: "opened", at: T0.toISOString(), raw: null });
    await writeFile(join(dir, "deliveries-fresh.json"), JSON.stringify([delivery("old-1"), delivery("old-2")]));
    await tickAt(s, at(0));
    await until(async () => (await s.log()).length === 1, "the baseline line");
    const [line] = await s.log();
    assert.deepEqual({ ...line, why: undefined }, { at: at(0).toISOString(), project: s.project, trigger: "fresh", outcome: "baseline", why: undefined });
    assert.match(String(line!.why), /\b2 deliveries\b/);
    assert.equal(s.engine.starts.length, 0);
    const replay = await s.call("POST", ["test"], { body: { project: s.project, name: "fresh" } });
    assert.equal(replay.status, 400);
    assert.match(String((replay.json as { error: string }).error), /no saved delivery/);

    // The next poll gets the cursor the baseline set, and its delivery asks for a run.
    await writeFile(join(dir, "deliveries-fresh.json"), JSON.stringify([delivery("new-1")]));
    await tickAt(s, at(10));
    await until(async () => (await s.log()).length === 2, "the second poll's line");
    assert.equal(startsOf(dir, "fresh"), 2);
    assert.match(await readFile(join(dir, "calls.log"), "utf8"), /^fresh start null\nfresh end\nfresh start 1\nfresh end\n$/);
    assert.deepEqual(outcomes(await s.log(), "fresh"), ["baseline", "started"]);
    assert.equal(s.engine.starts[0]!.tags!["sous.delivery"], "new-1");
  } finally {
    await s.close();
  }
});

test("a connector folder with a problem is logged once, and the trigger polls once it reads", async () => {
  const dir = tempFolder();
  const folder = join(dir, "connector");
  const s = await setup(triggersPart, scriptedFile(dir, [{ name: "later", connector: folder }]), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["later"]);
    for (const second of [0, 10, 20, 30]) await tickAt(s, at(second));
    await settle();
    const lines = await s.log();
    assert.deepEqual(outcomes(lines, "later"), ["problem"]);
    assert.match(String(lines[0]!.why), /does not exist/);
    assert.equal(startsOf(dir, "later"), 0);

    await cp(SCRIPTED, folder, { recursive: true });
    await tickAt(s, at(40));
    await until(async () => outcomes(await s.log(), "later").length === 2, "the poll after the folder reads");
    assert.deepEqual(outcomes(await s.log(), "later"), ["problem", "baseline"]);
  } finally {
    await s.close();
  }
});
