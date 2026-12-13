// The search's changelog gives a field's id beside its name, and a webhook's changelog gives the
// name alone. A field whose name differs from its id, such as Fix Version (fixVersions) or a
// custom field such as Sprint (customfield_10020), still gives one id on both paths.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAnswer, type Delivery } from "@sous-run/connector";
import { jira } from "../src/index.js";

const SITE = "https://acme.atlassian.net";
const ANA = { accountId: "5b10ac8d82e05b22cc7d4ef5", accountType: "atlassian", displayName: "Ana Lima" };
const AT = "2026-12-12T10:00:00.000+0000";

/** The two changes, as the search's changelog gives them, with fieldId. */
const POLLED = [
  { field: "Fix Version", fieldtype: "jira", fieldId: "fixVersions", from: null, fromString: null, to: "10100", toString: "1.2" },
  { field: "Sprint", fieldtype: "custom", fieldId: "customfield_10020", from: "", fromString: "", to: "7", toString: "Sprint 7" },
];
/** The same changes as a webhook's changelog gives them, without fieldId. */
const HOOKED = POLLED.map(({ fieldId: _fieldId, ...item }) => item);

const FIELDS = { summary: "Ship 1.2", status: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate" } }, labels: [], updated: AT };

let restore = () => {};
afterEach(() => restore());

/** The deliveries a poll gives for the issue's one change, after a baseline on an empty project. */
async function polled(): Promise<Delivery[]> {
  const index: unknown[] = [];
  const original = globalThis.fetch;
  restore = () => void (globalThis.fetch = original);
  globalThis.fetch = async () => Response.json({ issues: index, isLast: true });
  const settings = { site: SITE, api: "http://jira.test", project: "ENG" };
  const secrets = { JIRA_EMAIL: "sam@acme.test", JIRA_API_TOKEN: "test-token" };
  const baseline = await jira.poll({ settings, cursor: null, secrets });
  index.push({ id: "10007", key: "ENG-7", fields: FIELDS, changelog: { histories: [{ id: "5", author: ANA, created: AT, items: POLLED }] } });
  const answer = await jira.poll({ settings, cursor: baseline.cursor, secrets });
  assert.deepEqual(checkAnswer("poll", answer), []);
  return answer.deliveries;
}

/** The deliveries a webhook gives for the same change. */
async function hooked(): Promise<Delivery[]> {
  const body = {
    timestamp: Date.parse("2026-12-12T10:00:00.000Z"),
    webhookEvent: "jira:issue_updated",
    user: ANA,
    issue: { id: "10007", key: "ENG-7", fields: FIELDS },
    changelog: { id: 5, items: HOOKED },
  };
  const answer = await jira.receive({
    settings: { site: SITE },
    headers: { "content-type": "application/json" },
    query: { secret: "test-secret" },
    body: Buffer.from(JSON.stringify(body)),
    secrets: { JIRA_WEBHOOK_SECRET: "test-secret" },
  });
  assert.deepEqual(checkAnswer("receive", answer), []);
  return answer.accept ? answer.deliveries : [];
}

test("a Fix Version change and a Sprint change give the same ids and fields from a poll and from a webhook", async () => {
  const fromPoll = (await polled()).map(({ id, kind, fields }) => ({ id, kind, fields }));
  const fromHook = (await hooked()).map(({ id, kind, fields }) => ({ id, kind, fields }));
  assert.equal(fromPoll.length, 2);
  assert.notEqual(fromPoll[0].id, fromPoll[1].id);
  assert.deepEqual(fromHook, fromPoll);
});
