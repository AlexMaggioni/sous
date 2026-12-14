// An assignee taken off an issue gives `unassigned`, with that person as fields.assignee, on poll and
// on webhooks, as the GitHub, GitLab and Jira connectors give it. A change from one person to
// another gives `assigned` for the new one and `unassigned` for the one before, as GitHub and GitLab
// give it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { idsOf, loadCase, sign, startReplay } from "./helpers/replay.js";
import { historyEntry, pollIssue } from "./helpers/standin.js";

const CURSOR = "2026-12-13T09:00:00.000Z";
const GRACE = { id: "grace", name: "Grace Hopper" };
const ADA = { id: "ada", name: "Ada Lovelace" };

/** The kind, id and fields of each delivery, in order. */
const summary = (deliveries: Delivery[]) => deliveries.map((one) => ({ kind: one.kind, id: one.id, fields: one.fields }));

/** Calls receive with the payload, signed with the recordings' secret, and answers its deliveries. */
async function receive(payload: unknown): Promise<Delivery[]> {
  const body = Buffer.from(JSON.stringify(payload));
  const answer = await connector.receive!({ settings: {}, headers: { "linear-signature": sign(body, "lin_wh_test") }, query: {}, body, secrets: { LINEAR_WEBHOOK_SECRET: "lin_wh_test" } });
  assert.ok(answer.accept, answer.accept ? "" : answer.why);
  return answer.deliveries;
}

test("a poll gives a history entry that takes the assignee off as unassigned, with that person's name", async () => {
  const deliveries = await pollIssue("2026-12-01T09:00:00.000Z", [
    historyEntry("entry-1", "2026-12-13T10:00:00.000Z", { fromAssignee: GRACE, fromAssigneeId: GRACE.id, toAssignee: null }),
  ], CURSOR);
  assert.deepEqual(summary(deliveries), [{ kind: "unassigned", id: "entry-1:unassigned", fields: { assignee: "Grace Hopper", state: "Todo" } }]);
});

test("a poll gives the former assignee's id when Linear no longer shows that user", async () => {
  // Linear's schema: fromAssignee is null when "the recorded resource is no longer available to you".
  const deliveries = await pollIssue("2026-12-01T09:00:00.000Z", [
    historyEntry("entry-1", "2026-12-13T10:00:00.000Z", { fromAssignee: null, fromAssigneeId: "user-gone", toAssignee: null }),
  ], CURSOR);
  assert.deepEqual(summary(deliveries), [{ kind: "unassigned", id: "entry-1:unassigned", fields: { assignee: "user-gone", state: "Todo" } }]);
});

test("a poll gives a change from one assignee to another as assigned and unassigned", async () => {
  const deliveries = await pollIssue("2026-12-01T09:00:00.000Z", [
    historyEntry("entry-1", "2026-12-13T10:00:00.000Z", { fromAssignee: ADA, fromAssigneeId: ADA.id, toAssignee: GRACE }),
  ], CURSOR);
  assert.deepEqual(summary(deliveries), [
    { kind: "assigned", id: "entry-1:assigned", fields: { assignee: "Grace Hopper", state: "Todo" } },
    { kind: "unassigned", id: "entry-1:unassigned", fields: { assignee: "Ada Lovelace", state: "Todo" } },
  ]);
});

test("a webhook update that clears the assignee gives unassigned, with the former assignee's id", async () => {
  const payload = loadCase("07-receive-assigned.json").body;
  const former = payload.data.assigneeId as string;
  payload.data.assignee = null;
  payload.data.assigneeId = null;
  payload.updatedFrom = { updatedAt: "2026-12-12T10:06:00.000Z", assigneeId: former };
  // updatedFrom holds only the old id, so the id stands in for the name, as for a removed label.
  assert.deepEqual(summary(await receive(payload)), [
    { kind: "unassigned", id: `${payload.data.id}:unassigned:${former}:${payload.data.updatedAt}`, fields: { assignee: former, state: "Todo" } },
  ]);
});

test("a webhook update from one assignee to another gives assigned and unassigned", async () => {
  const payload = loadCase("07-receive-assigned.json").body;
  payload.updatedFrom = { updatedAt: "2026-12-12T10:06:00.000Z", assigneeId: "ada0c0de-0000-4000-8000-000000000002" };
  const now = payload.data.assigneeId as string;
  assert.deepEqual(summary(await receive(payload)), [
    { kind: "assigned", id: `${payload.data.id}:assigned:${now}:${payload.data.updatedAt}`, fields: { assignee: "Grace Hopper", state: "Todo" } },
    { kind: "unassigned", id: `${payload.data.id}:unassigned:ada0c0de-0000-4000-8000-000000000002:${payload.data.updatedAt}`, fields: { assignee: "ada0c0de-0000-4000-8000-000000000002", state: "Todo" } },
  ]);
});

test("the recorded unassignment webhook gives its delivery", async () => {
  const recorded = loadCase("13-receive-unassigned.json");
  const deliveries = await receive(recorded.body);
  assert.deepEqual(idsOf(deliveries), recorded.expect.deliveries);
  assert.deepEqual(deliveries.map((one) => one.kind), ["unassigned"]);
});

test("the recorded poll gives its unassignment with the former assignee's name", async () => {
  const recorded = loadCase("02-poll.json");
  const replay = await startReplay(recorded.exchanges);
  try {
    const answer = await connector.poll!({ settings: { ...recorded.settings, api: replay.api }, cursor: recorded.cursor, secrets: recorded.secrets });
    const unassigned = answer.deliveries.filter((one) => one.kind === "unassigned");
    assert.deepEqual(summary(unassigned), [
      { kind: "unassigned", id: "4157a04b-0000-4000-8000-000000000009:unassigned", fields: { assignee: "Grace Hopper", state: "In Progress" } },
    ]);
    assert.deepEqual(unassigned[0]!.actor, { name: "Ada Lovelace", bot: false });
  } finally {
    await replay.close();
  }
});
