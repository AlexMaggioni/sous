// The stand-in connector and its ticket service (design 6.6), end to end: the service runs as a
// child process, and each verb of the connector runs through callConnector, as a trigger runs it.

import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";
import { connectorEntry } from "../src/connector-entry.js";
import { callConnector, connectorEnv } from "../src/runner.js";
import { STAND_IN, api, hookCatcher, startService, tempFolder, type Service } from "./helpers/stand-in.js";

const TOKEN = "stand-in-token";
const HOOK_SECRET = "stand-in-hook-secret";
const env = connectorEnv(process.env, { STAND_IN_TOKEN: TOKEN, STAND_IN_WEBHOOK_SECRET: HOOK_SECRET });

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

/** Starts the service on a new state file, with the token and any other arguments. */
async function service(args: string[] = [], state = join(tempFolder(), "state.json")) {
  const started = await startService(["--state", state, "--token", TOKEN, ...args]);
  running.push(started);
  return { ...started, state };
}

const poll = (url: string, cursor: string | null) =>
  callConnector({ entry: entry(), name: "stand-in", verb: "poll", request: { settings: { api: url }, cursor }, env });

test("describe names the stand-in, its three verbs and its secrets", async () => {
  const answer = await callConnector({ entry: entry(), verb: "describe", request: {}, env });
  assert.equal(answer.name, "stand-in");
  assert.deepEqual(answer.verbs, ["poll", "receive", "report"]);
  assert.deepEqual([...answer.secrets].sort(), ["STAND_IN_TOKEN", "STAND_IN_WEBHOOK_SECRET"]);
});

test("the service refuses a call without its token", async () => {
  const { url } = await service();
  assert.equal((await api({ url }, undefined, "GET", "/events")).status, 401);
  assert.equal((await api({ url }, "wrong", "GET", "/events")).status, 401);
});

test("a ticket labeled through the API comes out of the next poll once", async () => {
  const { url } = await service();
  const opened = await api({ url }, TOKEN, "POST", "/tickets", { title: "Fix the login", body: "It fails.", actor: "alice" });
  assert.equal(opened.status, 201);
  const id = opened.json.id;

  const baseline = await poll(url, null);
  assert.deepEqual(baseline.deliveries, []);

  assert.equal((await api({ url }, TOKEN, "POST", `/tickets/${id}/labels`, { label: "agent", actor: "alice" })).status, 200);
  const next = await poll(url, baseline.cursor);
  assert.equal(next.deliveries.length, 1);
  const [delivery] = next.deliveries;
  assert.equal(delivery.source, "stand-in");
  assert.equal(delivery.kind, "labeled");
  assert.equal(delivery.item, `stand-in:${id}`);
  assert.deepEqual(delivery.actor, { name: "alice", bot: false });
  assert.equal(delivery.title, "Fix the login");
  assert.deepEqual(delivery.labels, ["agent"]);
  assert.equal(delivery.fields?.label, "agent");
  assert.equal(delivery.fields?.state, "open");

  const again = await poll(url, next.cursor);
  assert.deepEqual(again.deliveries, []);
  assert.equal(again.cursor, next.cursor);
});

test("each kind of change comes out of a poll, with a bot flagged as one", async () => {
  const { url } = await service();
  const baseline = await poll(url, null);
  const { json: ticket } = await api({ url }, TOKEN, "POST", "/tickets", { title: "T", actor: "bob" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/labels`, { label: "agent", actor: "helper[bot]" });
  await api({ url }, TOKEN, "DELETE", `/tickets/${ticket.id}/labels/agent`, { actor: "bob" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/comments`, { text: "Look at this.", actor: "bob" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/assign`, { assignee: "carol", actor: "bob" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/close`, { actor: "bob" });
  await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/reopen`, { actor: "bob" });
  const { deliveries } = await poll(url, baseline.cursor);
  assert.deepEqual(
    deliveries.map((delivery) => delivery.kind),
    ["opened", "labeled", "unlabeled", "commented", "assigned", "closed", "reopened"],
  );
  assert.deepEqual(deliveries[1].actor, { name: "helper[bot]", bot: true });
  assert.equal(deliveries[2].fields?.label, "agent");
  assert.equal(deliveries[3].fields?.comment, "Look at this.");
  assert.equal(deliveries[4].fields?.assignee, "carol");
  assert.equal(deliveries[5].fields?.state, "closed");
  assert.equal(new Set(deliveries.map((delivery) => delivery.id)).size, 7);
});

test("a poll reads past one page of events", async () => {
  const { url } = await service();
  const baseline = await poll(url, null);
  const { json: ticket } = await api({ url }, TOKEN, "POST", "/tickets", { title: "Many", actor: "bob" });
  for (let at = 0; at < 120; at += 1) await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/comments`, { text: `${at}`, actor: "bob" });
  const { deliveries, cursor } = await poll(url, baseline.cursor);
  assert.equal(deliveries.length, 121);
  assert.equal(cursor, deliveries.at(-1)!.id);
});

test("a restart of the service keeps its tickets and its events", async () => {
  const first = await service();
  const { json: ticket } = await api(first, TOKEN, "POST", "/tickets", { title: "Kept", actor: "alice" });
  await api(first, TOKEN, "POST", `/tickets/${ticket.id}/labels`, { label: "agent", actor: "alice" });
  const before = await poll(first.url, null);
  await first.stop();

  const second = await service([], first.state);
  const read = await api(second, TOKEN, "GET", `/tickets/${ticket.id}`);
  assert.equal(read.json.title, "Kept");
  assert.deepEqual(read.json.labels, ["agent"]);
  assert.equal((await poll(second.url, null)).cursor, before.cursor);
  await api(second, TOKEN, "POST", `/tickets/${ticket.id}/comments`, { text: "After the restart.", actor: "alice" });
  const after = await poll(second.url, before.cursor);
  assert.deepEqual(after.deliveries.map((delivery) => delivery.kind), ["commented"]);
  assert.ok(Number(after.cursor) > Number(before.cursor));
});

test("a webhook the service signs is accepted, and one with a changed byte is refused", async () => {
  const catcher = await hookCatcher();
  try {
    const { url } = await service(["--webhook", catcher.url, "--webhook-secret", HOOK_SECRET]);
    const { json: ticket } = await api({ url }, TOKEN, "POST", "/tickets", { title: "Hooked", actor: "alice" });
    await api({ url }, TOKEN, "POST", `/tickets/${ticket.id}/labels`, { label: "agent", actor: "alice" });
    assert.equal(catcher.hooks.length, 2);
    const hook = catcher.hooks[1];
    const receive = (body: Buffer) =>
      callConnector({
        entry: entry(),
        name: "stand-in",
        verb: "receive",
        request: { settings: { api: url }, headers: hook.headers, query: {}, body64: body.toString("base64") },
        env,
      });

    const good = await receive(hook.body);
    assert.equal(good.accept, true);
    assert.ok(good.accept);
    assert.equal(good.deliveries.length, 1);
    assert.equal(good.deliveries[0].kind, "labeled");
    assert.equal(good.deliveries[0].item, `stand-in:${ticket.id}`);
    assert.equal(good.deliveries[0].fields?.label, "agent");
    const polled = await poll(url, String(Number(good.deliveries[0].id) - 1));
    assert.equal(polled.deliveries[0].id, good.deliveries[0].id);

    const changed = Buffer.from(hook.body);
    changed[changed.length - 2] ^= 1;
    const bad = await receive(changed);
    assert.equal(bad.accept, false);
    assert.ok(!bad.accept && bad.why.length > 0);
  } finally {
    await catcher.close();
  }
});

test("a report adds the text as a comment on the item's ticket", async () => {
  const { url } = await service();
  const { json: ticket } = await api({ url }, TOKEN, "POST", "/tickets", { title: "Reported", actor: "alice" });
  const delivery = { id: "1", source: "stand-in", kind: "labeled", item: `stand-in:${ticket.id}`, at: "2026-12-13T10:00:00Z", raw: null };
  const answer = await callConnector({
    entry: entry(),
    name: "stand-in",
    verb: "report",
    request: { settings: { api: url }, item: `stand-in:${ticket.id}`, delivery, status: "started", text: "sous started a run.", run: "r-1", results: {} },
    env,
  });
  assert.deepEqual(answer, { ok: true });
  const read = await api({ url }, TOKEN, "GET", `/tickets/${ticket.id}`);
  assert.equal(read.json.comments.length, 1);
  assert.ok(read.json.comments[0].text.includes("sous started a run."), read.json.comments[0].text);
  const { deliveries } = await poll(url, "1");
  assert.deepEqual(deliveries.at(-1)?.actor?.bot, true);
});
