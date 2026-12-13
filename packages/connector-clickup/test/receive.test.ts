// The ClickUp connector's receive: the X-Signature proof, and each webhook's history items as
// deliveries.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { checkAnswer } from "@sous-run/connector";
import { clickup } from "../src/index.js";
import { iso, recording, sign } from "./helpers/replay.js";

const SECRET = "test-webhook-secret";
const secrets = { CLICKUP_WEBHOOK_SECRET: SECRET };
const WEBHOOK = "4b67ac88-e506-4a29-9d42-26e504e3435e";
const dana = { id: 81234567, username: "Dana Reyes", email: "dana@example.com" };

/** Calls receive with a body, signed with the secret unless a signature is given. */
async function receive(body: unknown, options: { signature?: string | null; settings?: Record<string, unknown> } = {}) {
  const raw = Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
  const signature = options.signature === undefined ? sign(raw, SECRET) : options.signature;
  const headers: Record<string, string> = { "content-type": "application/json", ...(signature === null ? {} : { "x-signature": signature }) };
  return clickup.receive!({ settings: options.settings ?? {}, headers, query: {}, body: raw, secrets });
}

/** The deliveries of an accepted answer. */
function accepted(answer: Awaited<ReturnType<typeof receive>>) {
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: import("@sous-run/connector").Delivery[] }).deliveries;
}

/** A webhook body of one history item on a task. */
function hook(event: string, field: string, extra: Record<string, unknown>, user: Record<string, unknown> = dana) {
  return {
    event,
    history_items: [{ id: "2800000000000000001", type: 1, date: "1765620300000", field, parent_id: "901200001", data: {}, source: null, user, ...extra }],
    task_id: "86c1aaa01",
    webhook_id: WEBHOOK,
  };
}

const receiveCases = readdirSync(new URL("../recordings/", import.meta.url)).filter((file) => recording(file).verb === "receive");

test("the recordings hold a receive case for each kind the webhook gives", () => {
  const kinds = new Set(receiveCases.flatMap((file) => recording(file).expect!.deliveries.map((delivery) => delivery.kind)));
  assert.deepEqual([...kinds].sort(), ["assigned", "closed", "commented", "labeled", "opened", "reopened", "unassigned", "unlabeled", "updated"]);
});

test("each recorded webhook, signed, gives the deliveries its case expects, twice the same", async () => {
  for (const file of receiveCases) {
    const recorded = recording(file);
    for (let round = 0; round < 2; round++) {
      const answer = await receive(recorded.body, { settings: recorded.settings });
      assert.deepEqual(checkAnswer("receive", answer), [], file);
      const deliveries = accepted(answer);
      assert.deepEqual(deliveries.map(({ id, kind, item }) => ({ id, kind, item })), recorded.expect!.deliveries, file);
    }
  }
});

test("a created task gives opened from its task_creation item, and nothing for its first status", async () => {
  const body = recording("10-receive-task-created.json").body as { history_items: unknown[] };
  assert.deepEqual(accepted(await receive(body)), [
    {
      id: "2800763136700363640",
      source: "clickup",
      kind: "opened",
      item: "clickup:86c1aaa05",
      actor: { name: "Dana Reyes", bot: false },
      link: "https://app.clickup.com/t/86c1aaa05",
      at: iso("1765620300000"),
      raw: body,
    },
  ]);
  const firstStatus = { event: "taskStatusUpdated", history_items: [body.history_items[0]], task_id: "86c1aaa05", webhook_id: WEBHOOK };
  assert.deepEqual(accepted(await receive(firstStatus)), []);
});

test("a status change gives closed, reopened or updated, with the new status as state", async () => {
  const cases = [
    ["11-receive-status-closed.json", "closed", "complete"],
    ["12-receive-status-reopened.json", "reopened", "to do"],
    ["13-receive-status-updated.json", "updated", "in progress"],
  ] as const;
  for (const [file, kind, state] of cases) {
    const body = recording(file).body as { history_items: { id: string; date: string }[] };
    const [delivery] = accepted(await receive(body));
    assert.deepEqual(delivery, {
      id: body.history_items[0]!.id,
      source: "clickup",
      kind,
      item: "clickup:86c1aaa01",
      actor: { name: "Dana Reyes", bot: false },
      link: "https://app.clickup.com/t/86c1aaa01",
      at: iso(body.history_items[0]!.date),
      fields: { state },
      raw: body,
    });
  }
  const done = hook("taskStatusUpdated", "status", {
    before: { status: "review", type: "custom" },
    after: { status: "shipped", type: "done" },
  });
  assert.equal(accepted(await receive(done))[0]!.kind, "closed");
});

test("an added tag gives labeled with its label, and a removed one unlabeled", async () => {
  const added = recording("14-receive-tag-added.json").body;
  const [labeled] = accepted(await receive(added));
  assert.equal(labeled!.kind, "labeled");
  assert.deepEqual(labeled!.fields, { label: "sous" });
  const removed = hook("taskTagUpdated", "tag", { before: [{ name: "sous", tag_fg: "#800000", tag_bg: "#800000" }], after: null });
  const [unlabeled] = accepted(await receive(removed));
  assert.deepEqual({ id: unlabeled!.id, kind: unlabeled!.kind, fields: unlabeled!.fields }, { id: "2800000000000000001:sous", kind: "unlabeled", fields: { label: "sous" } });
  const removedByName = hook("taskTagUpdated", "tag_removed", { before: [{ name: "agent" }], after: null });
  assert.deepEqual(accepted(await receive(removedByName)).map(({ kind, fields }) => ({ kind, fields })), [{ kind: "unlabeled", fields: { label: "agent" } }]);
  const two = hook("taskTagUpdated", "tag", { before: null, after: [{ name: "a" }, { name: "b" }] });
  assert.deepEqual(accepted(await receive(two)).map(({ id, fields }) => ({ id, fields })), [
    { id: "2800000000000000001:a", fields: { label: "a" } },
    { id: "2800000000000000001:b", fields: { label: "b" } },
  ]);
});

test("an added assignee gives assigned with the assignee's name", async () => {
  const [assigned] = accepted(await receive(recording("15-receive-assignee-added.json").body));
  assert.equal(assigned!.kind, "assigned");
  assert.deepEqual(assigned!.fields, { assignee: "Sam Lee" });
});

test("a posted comment gives commented, with the comment's text as comment and body", async () => {
  const [commented] = accepted(await receive(recording("16-receive-comment-posted.json").body));
  assert.equal(commented!.kind, "commented");
  assert.equal(commented!.body, "Please also check the reset link.");
  assert.deepEqual(commented!.fields, { comment: "Please also check the reset link." });
  assert.deepEqual(commented!.actor, { name: "Dana Reyes", bot: false });
});

test("another change to a task gives updated, with the field ClickUp names", async () => {
  const [updated] = accepted(await receive(recording("17-receive-due-date-updated.json").body));
  assert.equal(updated!.kind, "updated");
  assert.deepEqual(updated!.fields, { field: "due_date" });
});

test("one history item sent as taskUpdated and as its own event gives the same id", async () => {
  const own = recording("11-receive-status-closed.json").body as Record<string, unknown>;
  const asUpdated = { ...own, event: "taskUpdated" };
  assert.deepEqual(accepted(await receive(asUpdated)), accepted(await receive(own)).map((delivery) => ({ ...delivery, raw: asUpdated })));
});

test("a change by the token's own user, given as settings.user, or by ClickBot, is from a bot", async () => {
  const body = recording("16-receive-comment-posted.json").body;
  for (const user of [81234567, "81234567"]) {
    assert.deepEqual(accepted(await receive(body, { settings: { user } }))[0]!.actor, { name: "Dana Reyes", bot: true });
  }
  assert.equal(accepted(await receive(body, { settings: { user: 90000001 } }))[0]!.actor!.bot, false);
  const byClickBot = hook("taskUpdated", "due_date", { before: null, after: "1765792800000" }, { id: -1, username: "ClickBot" });
  assert.deepEqual(accepted(await receive(byClickBot))[0]!.actor, { name: "ClickBot", bot: true });
});

test("a settings.user that is not a user id is refused with a sentence", async () => {
  await assert.rejects(receive(recording("16-receive-comment-posted.json").body, { settings: { user: "me" } }), /settings\.user/);
});

test("a webhook event the connector does not map is accepted with no deliveries", async () => {
  assert.deepEqual(await receive(recording("18-receive-task-deleted.json").body), { accept: true, deliveries: [] });
  const list = { event: "listUpdated", history_items: [{ id: "1", date: "1765620300000", field: "name", user: dana, before: "a", after: "b" }], list_id: "901200001", webhook_id: WEBHOOK };
  assert.deepEqual(await receive(list), { accept: true, deliveries: [] });
});

test("a webhook with no X-Signature is refused", async () => {
  const answer = await receive(recording("13-receive-status-updated.json").body, { signature: null });
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /X-Signature/);
});

test("a webhook signed with another secret is refused", async () => {
  const body = recording("13-receive-status-updated.json").body;
  const answer = await receive(body, { signature: sign(JSON.stringify(body), "another-secret") });
  assert.deepEqual(answer.accept, false);
  assert.match((answer as { why: string }).why, /X-Signature/);
});

test("the right signature is accepted, and one with one byte changed, cut short or empty is refused", async () => {
  const body = recording("13-receive-status-updated.json").body;
  const good = sign(JSON.stringify(body), SECRET);
  assert.equal((await receive(body, { signature: good })).accept, true);
  const changed = `${good.slice(0, 10)}${good[10] === "0" ? "1" : "0"}${good.slice(11)}`;
  for (const signature of [changed, good.slice(0, -2), "", good.toUpperCase()]) {
    assert.equal((await receive(body, { signature })).accept, false, signature);
  }
});

test("a body with one byte changed after it was signed is refused", async () => {
  const text = JSON.stringify(recording("13-receive-status-updated.json").body);
  const signature = sign(text, SECRET);
  const changed = text.replace("in progress", "in progresS");
  assert.notEqual(changed, text);
  const answer = await receive(changed, { signature });
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /X-Signature/);
  assert.equal((await receive(text, { signature })).accept, true);
});

test("a signed body that is not JSON is refused with a sentence", async () => {
  const answer = await receive("not json");
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /JSON/);
});
