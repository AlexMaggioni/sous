// A change of assignee from one person to another gives assigned for the new person and then
// unassigned for the old one, as the GitHub, GitLab, Linear and ClickUp connectors give it. An
// unassigned names the person taken off. Jira's changelog item has the old value in from and
// fromString and the new one in to and toString (ChangeDetails in the REST v3 API, and the
// issuetype item of the issue_updated example on the webhooks page).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type Delivery } from "@sous-run/connector";
import { issueDeliveries, jira, type Context } from "../src/index.js";
import { recording } from "./helpers/replay.js";

const SECRET = "test-secret";
const ANA = "5b10ac8d82e05b22cc7d4ef5";
const BEN = "5b10ac8d82e05b22cc7d4ef6";
const context: Context = { site: "https://acme.atlassian.net", self: null, categories: new Map([["3", "indeterminate"]]) };
const item = (from: string | null, fromString: string | null, to: string | null, toString: string | null) => ({ field: "assignee", fieldtype: "jira", fieldId: "assignee", from, fromString, to, toString });

/** The id, kind and fields of each change delivery the poll gives for one history of these items. */
function polled(items: unknown[]) {
  const issue = {
    id: "10003",
    key: "ENG-3",
    fields: { summary: "S", status: { id: "3", name: "In Progress" }, labels: [], created: "2026-12-01T00:00:00.000+0000", updated: "2026-12-11T11:00:00.000+0000" },
    changelog: { histories: [{ id: "7", author: { accountId: ANA, accountType: "atlassian", displayName: "Ana Lima" }, created: "2026-12-11T11:00:00.000+0000", items }] },
  };
  return summary(issueDeliveries(issue, context).filter((one) => one.id.startsWith("history:")));
}

/** The deliveries of a webhook body, received with the secret in its address. */
async function received(body: unknown): Promise<Delivery[]> {
  const answer = await jira.receive({ settings: { site: "https://acme.atlassian.net" }, headers: { "content-type": "application/json" }, query: { secret: SECRET }, body: Buffer.from(JSON.stringify(body)), secrets: { JIRA_WEBHOOK_SECRET: SECRET } });
  assert.deepEqual(checkAnswer("receive", answer), []);
  assert.ok(answer.accept, answer.accept ? "" : answer.why);
  return answer.deliveries;
}

const summary = (deliveries: Delivery[]) => deliveries.map(({ id, kind, fields }) => ({ id, kind, fields }));

test("a poll's change from one assignee to another gives assigned, then unassigned for the old one", () => {
  assert.deepEqual(polled([item(ANA, "Ana Lima", BEN, "Ben Okafor")]), [
    { id: "history:7:assignee", kind: "assigned", fields: { assignee: "Ben Okafor", state: "In Progress" } },
    { id: "history:7:assignee:unassigned", kind: "unassigned", fields: { assignee: "Ana Lima", state: "In Progress" } },
  ]);
});

test("a poll's cleared assignee gives unassigned with the old person's name, or the account id with no name", () => {
  assert.deepEqual(polled([item(ANA, "Ana Lima", null, null)]), [{ id: "history:7:assignee", kind: "unassigned", fields: { assignee: "Ana Lima", state: "In Progress" } }]);
  assert.deepEqual(polled([item(ANA, null, null, null)]), [{ id: "history:7:assignee", kind: "unassigned", fields: { assignee: ANA, state: "In Progress" } }]);
});

test("a first assignee gives assigned alone, with its id unchanged", () => {
  assert.deepEqual(polled([item(null, null, BEN, "Ben Okafor")]), [{ id: "history:7:assignee", kind: "assigned", fields: { assignee: "Ben Okafor", state: "In Progress" } }]);
});

test("the recorded reassignment webhook gives assigned and unassigned, with their own ids and names", async () => {
  const recorded = recording("10-receive-reassigned.json");
  const deliveries = await received(recorded.body);
  assert.deepEqual(deliveries.map(({ id, kind, item }) => ({ id, kind, item })), recorded.expect!.deliveries);
  assert.deepEqual(summary(deliveries), [
    { id: "history:10040:assignee", kind: "assigned", fields: { assignee: "Ben Okafor", state: "To Do" } },
    { id: "history:10040:assignee:unassigned", kind: "unassigned", fields: { assignee: "Ana Lima", state: "To Do" } },
  ]);
  assert.deepEqual(deliveries[1]!.actor, { name: "Ana Lima", bot: false });
});
