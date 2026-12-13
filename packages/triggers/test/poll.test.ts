// A connector trigger with poll, end to end with the stand-in connector and its ticket service
// (triggers design 6.1 and 6.6): the baseline, a later delivery that asks the engine for a run, a
// new baseline after the settings change, and a poll repeated after a crash.

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { tickAt, turnOn, until } from "./helpers/poll.js";
import { STAND_IN, api, startService, tempFolder, type Service } from "./helpers/stand-in.js";

const TOKEN = "stand-in-token-81d3";
const T0 = new Date("2027-01-04T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const secrets = `STAND_IN_TOKEN=${TOKEN}\n`;

const running: Service[] = [];
after(async () => {
  for (const service of running) await service.stop();
});

/** Starts the ticket service with the token, on a new state file. */
async function service(): Promise<Service> {
  const started = await startService(["--state", `${tempFolder()}/state.json`, "--token", TOKEN]);
  running.push(started);
  return started;
}

/** The trigger file of one stand-in trigger that polls each minute, with more settings. */
const FILE = (url: string, more = "") => `triggers:
  labeled:
    connector: ${JSON.stringify(STAND_IN)}
    settings:
      api: ${url}${more}
    secrets: [STAND_IN_TOKEN]
    poll: 1m
    when:
      kind: labeled
    workflow: implement
    inputs:
      ticket: "{{ item }}"
    report: none
`;

/** Ticks at `second` and waits for the log to reach `count` lines. */
async function pollTo(s: Setup, second: number, count: number): Promise<Array<Record<string, unknown>>> {
  await tickAt(s, at(second));
  await until(async () => (await s.log()).length === count, `${count} lines of the log after the poll at ${second} s`);
  return s.log();
}

/** Opens a ticket and labels it, as alice. */
async function labeled(url: string, title: string): Promise<number> {
  const { json: ticket } = await api({ url }, TOKEN, "POST", "/tickets", { title, actor: "alice" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/labels`, { label: "agent", actor: "alice" });
  return ticket.id;
}

test("the first poll is a baseline, and a later poll's delivery asks the engine for a run", async () => {
  const { url } = await service();
  await labeled(url, "Before the trigger");
  const s = await setup(triggersPart, FILE(url), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["labeled"]);
    const first = await pollTo(s, 0, 1);
    assert.deepEqual(first.map((line) => line.outcome), ["baseline"]);
    assert.equal(s.engine.starts.length, 0);

    const id = await labeled(url, "Fix the login");
    const lines = await pollTo(s, 60, 3);
    // The opened event is filtered, and the labeled one starts a run.
    assert.deepEqual(lines.map((line) => line.outcome), ["baseline", "filtered", "started"]);
    assert.equal(s.engine.starts.length, 1);
    const start = s.engine.starts[0]!;
    assert.equal(start.workflow, "implement");
    assert.deepEqual(start.inputs, { ticket: `stand-in:${id}` });
    assert.equal(start.title, "labeled: Fix the login");
    assert.equal(lines[2]!.run, "run-1");
  } finally {
    await s.close();
  }
});

test("a change of the trigger's settings starts a new baseline", async () => {
  const { url } = await service();
  const s = await setup(triggersPart, FILE(url), T0);
  await s.secrets(secrets);
  try {
    await turnOn(s, ["labeled"]);
    await pollTo(s, 0, 1);
    await labeled(url, "Under the old settings");
    await pollTo(s, 60, 3);

    await s.write(FILE(url, "\n      owner: alice"));
    await labeled(url, "Under the new settings");
    const lines = await pollTo(s, 120, 4);
    assert.equal(lines[3]!.outcome, "baseline");
    assert.equal(s.engine.starts.length, 1);

    await labeled(url, "After the new baseline");
    const after = await pollTo(s, 180, 6);
    assert.deepEqual(after.slice(4).map((line) => line.outcome), ["filtered", "started"]);
    assert.equal(s.engine.starts.length, 2);
  } finally {
    await s.close();
  }
});

test("the cursor is saved after the deliveries, so a poll repeated after a crash gives duplicate", async () => {
  const { url } = await service();
  const s = await setup(triggersPart, FILE(url), T0);
  await s.secrets(secrets);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let again: Awaited<ReturnType<ReturnType<typeof triggersPart>>> | undefined;
  try {
    await turnOn(s, ["labeled"]);
    await pollTo(s, 0, 1);
    await labeled(url, "Asked for once");
    // The engine holds its answer, so the first part is between the deliveries and the cursor.
    s.engine.answer = (_start, index) => held.then(() => ({ status: 200, json: { id: `run-${index + 1}` } }));
    await pollTo(s, 60, 2);
    await until(() => s.engine.starts.length === 1, "the run request");

    // A second part on the same home, as after a crash, polls again from the saved cursor.
    again = await triggersPart({ now: () => at(61) })({ url: s.engine.url, token: s.engine.token, home: s.home });
    await again.tick!();
    await until(async () => (await s.log()).length === 4, "the second part's poll");
    const lines = await s.log();
    assert.deepEqual(lines.slice(2).map((line) => line.outcome), ["filtered", "duplicate"]);
    assert.equal(s.engine.starts.length, 1);
  } finally {
    release();
    await again?.stop();
    await s.close();
  }
});
