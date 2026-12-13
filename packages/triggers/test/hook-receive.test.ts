// A connector trigger without poll takes webhooks at its address (triggers design 4.2, last
// paragraph). The part hands the request to the connector's receive, whose deliveries go through
// the pipeline: accepted, the hook answers 202 with each delivery's outcome; refused, 401.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { STAND_IN, tempFolder } from "./helpers/stand-in.js";

const T0 = new Date("2027-01-04T10:00:00.000Z");
const WEBHOOK_SECRET = "stand-in-hook-6a1f";
const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));

const STAND_IN_FILE = `triggers:
  stand:
    connector: ${JSON.stringify(STAND_IN)}
    secrets: [STAND_IN_WEBHOOK_SECRET]
    workflow: build
`;

/** A stand-in service's event, as its webhook sends it. */
const event = {
  id: 7,
  kind: "opened",
  at: T0.toISOString(),
  actor: { name: "ana", bot: false },
  ticket: { id: 3, title: "Fix the login", state: "open", labels: ["bug"], body: "It fails." },
};

const signed = (body: string, key = WEBHOOK_SECRET) => `sha256=${createHmac("sha256", key).update(body).digest("hex")}`;

async function turnOn(s: { call: (method: string, path: string[], options: { body: unknown }) => Promise<unknown>; project: string }, name: string) {
  assert.deepEqual(await s.call("POST", ["on"], { body: { project: s.project, names: [name] } }), { status: 200, json: { names: [name] } });
}

test("a signed webhook the stand-in's receive accepts starts a run and answers 202 with the outcome", async () => {
  const s = await setup(triggersPart, STAND_IN_FILE, T0);
  await s.secrets(`STAND_IN_WEBHOOK_SECRET=${WEBHOOK_SECRET}\n`);
  try {
    await turnOn(s, "stand");
    const body = JSON.stringify(event);
    const answer = await s.hook([s.hash, "stand"], { headers: { "x-standin-signature": signed(body) }, body });
    assert.deepEqual(answer, { status: 202, json: { deliveries: [{ id: "7", outcome: "started", run: "run-1" }] } });
    assert.equal(s.engine.starts.length, 1);
    const lines = await s.log();
    assert.deepEqual(
      lines.map((line) => [line.outcome, line.delivery, line.item, line.run]),
      [["started", "7", "stand-in:3", "run-1"]],
    );
  } finally {
    await s.close();
  }
});

test("a webhook the stand-in's receive refuses answers 401 with only its outcome, and the log says why", async () => {
  const s = await setup(triggersPart, STAND_IN_FILE, T0);
  await s.secrets(`STAND_IN_WEBHOOK_SECRET=${WEBHOOK_SECRET}\n`);
  try {
    await turnOn(s, "stand");
    const body = JSON.stringify(event);
    const answer = await s.hook([s.hash, "stand"], { headers: { "x-standin-signature": signed(body, "another-key") }, body });
    assert.deepEqual(answer, { status: 401, json: { outcome: "refused" } });
    assert.equal(s.engine.starts.length, 0);
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => line.outcome), ["refused"]);
    assert.match(String(lines[0]!.why), /x-standin-signature header does not match/);
  } finally {
    await s.close();
  }
});

test("receive gets the headers, the query and the raw body, and each of its deliveries goes through the pipeline in order, a seen id as a duplicate", async () => {
  const dir = tempFolder();
  const file = `triggers:
  hooked:
    connector: ${JSON.stringify(RECEIVER)}
    settings: ${JSON.stringify({ dir, mode: "accept" })}
    secrets: [RECEIVER_SECRET]
    workflow: build
`;
  const s = await setup(triggersPart, file, T0);
  await s.secrets("RECEIVER_SECRET=receiver-secret-1\n");
  try {
    await turnOn(s, "hooked");
    const options = { query: { q: "From the query" }, headers: { "X-Note": "From a header" } };
    const answer = await s.hook([s.hash, "hooked"], { ...options, body: JSON.stringify({ ids: ["a", "b"] }) });
    assert.deepEqual(answer, {
      status: 202,
      json: {
        deliveries: [
          { id: "a", outcome: "started", run: "run-1" },
          { id: "b", outcome: "started", run: "run-2" },
        ],
      },
    });
    const again = await s.hook([s.hash, "hooked"], { ...options, body: JSON.stringify({ ids: ["b"] }) });
    assert.deepEqual(again, { status: 202, json: { deliveries: [{ id: "b", outcome: "duplicate" }] } });
    const lines = await s.log();
    assert.deepEqual(lines.map((line) => [line.delivery, line.outcome, line.title]), [
      ["a", "started", "From the query"],
      ["b", "started", "From the query"],
      ["b", "duplicate", "From the query"],
    ]);
    const saved = (await readFile(join(s.home, "triggers", "saved", `${s.hash}-hooked.jsonl`), "utf8")).split("\n").filter(Boolean);
    assert.equal((JSON.parse(saved[0]!) as { body?: string }).body, "From a header");
  } finally {
    await s.close();
  }
});
