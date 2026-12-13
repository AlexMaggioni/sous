// The pipeline (triggers design 4.4): a trigger's deliveries go one at a time, in order, through
// bot, duplicate and filtered, then the request for a run. The id is saved as seen before the run
// is asked for. Each delivery appends one line to the delivery log, and the trigger keeps its last
// 50 deliveries and the ids it saw in the last 30 days.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { createClient } from "@sous-run/sdk";
import { readTriggerFile } from "../src/file.js";
import { createPipeline } from "../src/pipeline.js";
import { openStore } from "../src/store.js";
import { fakeEngine, type FakeEngine } from "./helpers/engine.js";

const DAY = 24 * 60 * 60_000;
const PLACE = { project: "/work/app", hash: "0a1b2c3d" };
const TRIGGER = readTriggerFile(`triggers:
  ticket:
    connector: ./connectors/tracker
    when:
      kind: labeled
      fields.label: sous
    workflow: implement-ticket
    inputs:
      ticket: "{{ item }}"
`).triggers[0]!;

/** A labeled delivery that passes the filter, with the id and any other fields given. */
const delivery = (id: string, more: Partial<Delivery> = {}): Delivery => ({
  id,
  source: "tracker",
  kind: "labeled",
  item: `tracker:${id}`,
  title: `Ticket ${id}`,
  at: "2027-01-04T10:00:00.000Z",
  fields: { label: "sous" },
  raw: { id },
  ...more,
});

let engine: FakeEngine;
const homes: string[] = [];

before(async () => {
  engine = await fakeEngine();
});

after(async () => {
  await engine.close();
  for (const home of homes) await rm(home, { recursive: true, force: true });
});

/** A pipeline on a fresh home, with a clock the test moves, and a fresh stand-in log of starts. */
async function setup() {
  const home = await mkdtemp(join(tmpdir(), "sous-triggers-pipeline-"));
  homes.push(home);
  engine.starts = [];
  engine.answer = (_start, index) => ({ status: 201, json: { id: `run-${index + 1}` } });
  const clock = { now: new Date("2027-01-04T10:00:00.000Z") };
  const pipeline = createPipeline({ client: createClient({ url: engine.url, token: engine.token }), store: openStore(home), now: () => clock.now });
  const take = (d: Delivery) => pipeline.take(PLACE, TRIGGER, d);
  return { home, clock, pipeline, take };
}

test("a delivery that passes asks for a run, logs started with the run, and is saved", async () => {
  const { home, take, clock } = await setup();
  const line = await take(delivery("d-1"));
  assert.deepEqual(line, {
    at: clock.now.toISOString(),
    project: "/work/app",
    trigger: "ticket",
    outcome: "started",
    delivery: "d-1",
    item: "tracker:d-1",
    title: "Ticket d-1",
    run: "run-1",
  });
  assert.equal(engine.starts.length, 1);
  assert.equal(engine.starts[0]!.workflow, "implement-ticket");
  assert.deepEqual(engine.starts[0]!.inputs, { ticket: "tracker:d-1" });
  assert.deepEqual(engine.starts[0]!.tags, { "sous.trigger": "0a1b2c3d#ticket", "sous.item": "tracker:d-1", "sous.delivery": "d-1" });
  const logged = (await readFile(join(home, "triggers", "log.jsonl"), "utf8")).trim().split("\n").map((text) => JSON.parse(text) as unknown);
  assert.deepEqual(logged, [line]);
  const saved = (await readFile(join(home, "triggers", "saved", "0a1b2c3d-ticket.jsonl"), "utf8")).trim().split("\n").map((text) => JSON.parse(text) as unknown);
  assert.deepEqual(saved, [delivery("d-1")]);
});

test("a bot's delivery gives bot and asks for nothing", async () => {
  const { take } = await setup();
  const line = await take(delivery("d-1", { actor: { name: "sous-bot", bot: true } }));
  assert.equal(line.outcome, "bot");
  assert.equal(line.run, undefined);
  assert.equal(engine.starts.length, 0);
});

test("an id the trigger saw gives duplicate, and one it saw more than 30 days ago does not", async () => {
  const { take, clock } = await setup();
  assert.equal((await take(delivery("d-1"))).outcome, "started");
  clock.now = new Date(clock.now.getTime() + 29 * DAY);
  const again = await take(delivery("d-1"));
  assert.equal(again.outcome, "duplicate");
  assert.match(again.why ?? "", /d-1/);
  clock.now = new Date(clock.now.getTime() + 2 * DAY);
  assert.equal((await take(delivery("d-1"))).outcome, "started");
  assert.equal(engine.starts.length, 2);
});

test("a filtered delivery names the first path whose condition fails, and asks for nothing", async () => {
  const { take } = await setup();
  const line = await take(delivery("d-1", { fields: { label: "other" } }));
  assert.equal(line.outcome, "filtered");
  assert.equal(line.why, "when fields.label does not hold.");
  assert.equal(engine.starts.length, 0);
});

test("a start the server refuses logs failed with the server's sentence", async () => {
  const { take } = await setup();
  engine.answer = () => ({ status: 400, json: { error: "The workflow implement-ticket needs the input ticket." } });
  const line = await take(delivery("d-1"));
  assert.equal(line.outcome, "failed");
  assert.equal(line.why, "The workflow implement-ticket needs the input ticket.");
  assert.equal(line.run, undefined);
  assert.equal((await take(delivery("d-1"))).outcome, "duplicate", "the id was seen before the run was asked for");
});

test("an answer whose status is queued logs queued with the run", async () => {
  const { take } = await setup();
  engine.answer = () => ({ status: 201, json: { id: "run-q", status: "queued" } });
  const line = await take(delivery("d-1"));
  assert.equal(line.outcome, "queued");
  assert.equal(line.run, "run-q");
});

test("the id is saved as seen before the run is asked for", async () => {
  const { home, take } = await setup();
  let seen: unknown;
  engine.answer = () => {
    seen = JSON.parse(readFileSync(join(home, "triggers", "state", "0a1b2c3d-ticket.json"), "utf8"));
    return { status: 201, json: { id: "run-1" } };
  };
  await take(delivery("d-1"));
  assert.ok(Object.keys((seen as { seen: Record<string, string> }).seen).includes("d-1"), JSON.stringify(seen));
});

test("a trigger's deliveries go one at a time, in the order they came", async () => {
  const { take } = await setup();
  const order: string[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let firstAsked = () => {};
  const asked = new Promise<void>((done) => (firstAsked = done));
  engine.answer = async (start, index) => {
    order.push(`asked ${start.tags!["sous.delivery"]}`);
    if (index === 0) firstAsked();
    if (index === 0) await held;
    order.push(`answered ${start.tags!["sous.delivery"]}`);
    return { status: 201, json: { id: `run-${index + 1}` } };
  };
  const first = take(delivery("d-1"));
  const second = take(delivery("d-2"));
  const third = take(delivery("d-1"));
  await asked;
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual(order, ["asked d-1"], "the second waits for the first");
  release();
  const lines = await Promise.all([first, second, third]);
  assert.deepEqual(order, ["asked d-1", "answered d-1", "asked d-2", "answered d-2"]);
  assert.deepEqual(
    lines.map((line) => line.outcome),
    ["started", "started", "duplicate"],
  );
});

test("the trigger keeps its last 50 deliveries", async () => {
  const { home, take } = await setup();
  for (let index = 0; index < 52; index += 1) await take(delivery(`d-${index}`, { actor: { name: "sous-bot", bot: true } }));
  const saved = (await readFile(join(home, "triggers", "saved", "0a1b2c3d-ticket.jsonl"), "utf8")).trim().split("\n").map((text) => (JSON.parse(text) as Delivery).id);
  assert.deepEqual(saved, Array.from({ length: 50 }, (_, index) => `d-${index + 2}`));
});
