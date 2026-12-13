// Who is a bot (design choice 38): an account Linear flags as a bot or an app, a comment that
// carries the report's mark, or the account settings.user names. The key's own user is a person.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { loadCase, sign, startReplay } from "./helpers/replay.js";

const MARK = "Reported by sous.";
const SOUS_USER = "5005c0de-0000-4000-8000-000000000001";

async function pollRecorded(settings: Record<string, unknown>): Promise<{ deliveries: Delivery[]; queries: string[] }> {
  const recorded = loadCase("02-poll.json");
  const replay = await startReplay(recorded.exchanges);
  try {
    const answer = await connector.poll!({ settings: { ...recorded.settings, ...settings, api: replay.api }, cursor: recorded.cursor, secrets: recorded.secrets });
    return { deliveries: answer.deliveries, queries: replay.requests.map((request) => (request.body as { query: string }).query) };
  } finally {
    await replay.close();
  }
}

async function receive(payload: unknown, settings: Record<string, unknown> = {}): Promise<Delivery> {
  const body = Buffer.from(JSON.stringify(payload));
  const answer = await connector.receive!({ settings, headers: { "linear-signature": sign(body, "lin_wh_test") }, query: {}, body, secrets: { LINEAR_WEBHOOK_SECRET: "lin_wh_test" } });
  assert.ok(answer.accept && answer.deliveries.length === 1);
  return answer.deliveries[0]!;
}

function find(deliveries: Delivery[], kind: string, item: string): Delivery {
  const found = deliveries.find((delivery) => delivery.kind === kind && delivery.item === item);
  assert.ok(found, `no ${kind} delivery on ${item}`);
  return found;
}

test("on poll, an event by the key's own user is a person's, and the poll asks Linear nothing about that user", async () => {
  const { deliveries, queries } = await pollRecorded({});
  assert.deepEqual(find(deliveries, "closed", "linear:ENG-9").actor, { name: "sous", bot: false });
  assert.ok(queries.every((query) => !/viewer/.test(query)), "a poll asks for viewer");
});

test("on poll, an event by the account settings.user names is a bot's", async () => {
  const { deliveries } = await pollRecorded({ user: SOUS_USER });
  assert.deepEqual(find(deliveries, "closed", "linear:ENG-9").actor, { name: "sous", bot: true });
  assert.deepEqual(find(deliveries, "labeled", "linear:ENG-12").actor, { name: "Ada Lovelace", bot: false });
});

test("on poll, a comment that ends with the report's mark is a bot's, and one that does not is a person's", async () => {
  const { deliveries } = await pollRecorded({});
  const marked = find(deliveries, "commented", "linear:ENG-9");
  assert.ok(marked.body?.endsWith(`\n\n${MARK}`));
  assert.deepEqual(marked.actor, { name: "sous", bot: true });
  assert.deepEqual(find(deliveries, "commented", "linear:ENG-12").actor, { name: "Grace Hopper", bot: false });
});

test("on webhook, an event by the key's own user is a person's unless settings.user names that user", async () => {
  const payload = loadCase("05-receive-labeled.json").body;
  assert.equal((await receive(payload)).actor?.bot, false);
  assert.equal((await receive(payload, { user: payload.actor.id })).actor?.bot, true);
});

test("on webhook, a comment that ends with the report's mark is a bot's, and one that has it elsewhere is not", async () => {
  const payload = loadCase("11-receive-commented.json").body;
  payload.data.body = `The run started.\n\n${MARK}`;
  assert.deepEqual((await receive(payload)).actor, { name: "Grace Hopper", bot: true });
  payload.data.body = `${MARK} Or so it says.`;
  assert.deepEqual((await receive(payload)).actor, { name: "Grace Hopper", bot: false });
});

test("the report's comment ends with the mark, after the link", async () => {
  const recorded = loadCase("12-report.json");
  const replay = await startReplay(recorded.exchanges);
  try {
    await connector.report!({ ...recorded.request, settings: { api: replay.api }, secrets: recorded.secrets });
    const body = (replay.requests[0]!.body as { variables: { body: string } }).variables.body;
    assert.equal(body, `The run finished.\n\nhttps://github.com/acme/app/pull/7\n\n${MARK}`);
    assert.deepEqual(replay.requests[0]!.body, recorded.exchanges[0].request.body);
  } finally {
    await replay.close();
  }
});
