// A person taken off a task gives `unassigned`, with that person's name as fields.assignee, as the
// GitHub, GitLab and Jira connectors give it. ClickUp sends the removal as a history item whose
// field is `assignee_rem`. Its docs show only `assignee_add`, with the user in `after`, and
// third-party handlers read the removed user from `before`, so the connector reads `before` first.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { clickup } from "../src/index.js";
import { recording, sign } from "./helpers/replay.js";

const SECRET = "test-webhook-secret";
const sam = { id: 81234568, username: "Sam Lee", email: "sam@example.com" };

/** Calls receive with the body signed with the recordings' secret, and answers its deliveries. */
async function receive(body: unknown): Promise<Delivery[]> {
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  const answer = await clickup.receive!({ settings: {}, headers: { "x-signature": sign(raw, SECRET) }, query: {}, body: raw, secrets: { CLICKUP_WEBHOOK_SECRET: SECRET } });
  assert.ok(answer.accept, answer.accept ? "" : answer.why);
  return answer.deliveries;
}

/** A taskAssigneeUpdated body of one history item with the field and the parts given. */
function assigneeHook(field: string, parts: Record<string, unknown>) {
  const added = recording("15-receive-assignee-added.json").body as { history_items: Record<string, unknown>[] };
  const { after: _after, ...item } = added.history_items[0]!;
  return { ...added, history_items: [{ ...item, field, ...parts }] };
}

/** The kind, id and fields of each delivery, in order. */
const summary = (deliveries: Delivery[]) => deliveries.map((one) => ({ kind: one.kind, id: one.id, fields: one.fields }));

test("a removed assignee gives unassigned with the person's name, from before", async () => {
  const deliveries = await receive(assigneeHook("assignee_rem", { before: sam, after: null }));
  assert.deepEqual(summary(deliveries), [{ kind: "unassigned", id: "2800789353868594308", fields: { assignee: "Sam Lee" } }]);
  assert.deepEqual(deliveries[0]!.actor, { name: "Dana Reyes", bot: false });
});

test("a removed assignee given in after alone, or with no name, still gives unassigned", async () => {
  assert.deepEqual(summary(await receive(assigneeHook("assignee_rem", { before: null, after: sam }))), [
    { kind: "unassigned", id: "2800789353868594308", fields: { assignee: "Sam Lee" } },
  ]);
  assert.deepEqual(summary(await receive(assigneeHook("assignee_rem", { before: { id: 81234568 } }))), [
    { kind: "unassigned", id: "2800789353868594308", fields: { assignee: "81234568" } },
  ]);
});

test("a change from one assignee to another gives assigned and unassigned, one per history item", async () => {
  const add = assigneeHook("assignee_add", { after: sam });
  const remove = assigneeHook("assignee_rem", { before: { id: 81234567, username: "Dana Reyes" } });
  const body = { ...add, history_items: [add.history_items[0], { ...remove.history_items[0], id: "2800789353868594309" }] };
  assert.deepEqual(summary(await receive(body)), [
    { kind: "assigned", id: "2800789353868594308", fields: { assignee: "Sam Lee" } },
    { kind: "unassigned", id: "2800789353868594309", fields: { assignee: "Dana Reyes" } },
  ]);
});

test("the recorded assignee removal and tag removal give their deliveries", async () => {
  for (const [file, kind, fields] of [
    ["22-receive-assignee-removed.json", "unassigned", { assignee: "Sam Lee" }],
    ["21-receive-tag-removed.json", "unlabeled", { label: "sous" }],
  ] as const) {
    const recorded = recording(file);
    const deliveries = await receive(recorded.body);
    assert.deepEqual(deliveries.map(({ id, kind, item }) => ({ id, kind, item })), recorded.expect!.deliveries, file);
    assert.deepEqual(deliveries.map((one) => [one.kind, one.fields]), [[kind, fields]], file);
  }
});
