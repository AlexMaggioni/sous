// The stand-in declares its secrets per verb (design choice 37): poll and report read the
// service's token, and receive reads the webhook secret. Each verb runs with only its own.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { join } from "node:path";
import { after, test } from "node:test";
import { connectorEntry } from "../src/connector-entry.js";
import { callConnector, connectorEnv } from "../src/runner.js";
import { STAND_IN, api, startService, tempFolder, type Service } from "./helpers/stand-in.js";

const TOKEN = "stand-in-token";
const HOOK_SECRET = "stand-in-hook-secret";

/** The stand-in's entry, found as a trigger finds it. */
function entry(): string {
  const found = connectorEntry(STAND_IN, process.cwd(), tempFolder());
  assert.ok("entry" in found, JSON.stringify(found));
  return found.entry;
}

const running: Service[] = [];
after(async () => {
  for (const service of running) await service.stop();
});

test("describe lists both secrets", async () => {
  const answer = await callConnector({ entry: entry(), verb: "describe", request: {}, env: connectorEnv(process.env, {}) });
  assert.deepEqual([...answer.secrets].sort(), ["STAND_IN_TOKEN", "STAND_IN_WEBHOOK_SECRET"]);
});

test("a poll runs with only the token in its secrets", async () => {
  const service = await startService(["--state", join(tempFolder(), "state.json"), "--token", TOKEN]);
  running.push(service);
  const { json: ticket } = await api(service, TOKEN, "POST", "/tickets", { title: "Only the token", actor: "alice" });
  const env = connectorEnv(process.env, { STAND_IN_TOKEN: TOKEN });
  const answer = await callConnector({ entry: entry(), name: "stand-in", verb: "poll", request: { settings: { api: service.url }, cursor: "0" }, env });
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.item), [`stand-in:${ticket.id}`]);
});

test("a receive runs with only the webhook secret in its secrets", async () => {
  const event = {
    id: 7,
    kind: "labeled",
    ticket: { id: 3, title: "Only the secret", body: "", state: "open", labels: ["agent"], assignee: null },
    actor: { name: "alice", bot: false },
    at: "2026-12-13T10:00:00.000Z",
    label: "agent",
  };
  const body = Buffer.from(JSON.stringify(event));
  const signature = `sha256=${createHmac("sha256", HOOK_SECRET).update(body).digest("hex")}`;
  const env = connectorEnv(process.env, { STAND_IN_WEBHOOK_SECRET: HOOK_SECRET });
  const answer = await callConnector({
    entry: entry(),
    name: "stand-in",
    verb: "receive",
    request: { settings: {}, headers: { "x-standin-signature": signature }, query: {}, body64: body.toString("base64") },
    env,
  });
  assert.ok(answer.accept, JSON.stringify(answer));
  assert.deepEqual(answer.deliveries.map((delivery) => [delivery.id, delivery.kind, delivery.item]), [["7", "labeled", "stand-in:3"]]);
});
