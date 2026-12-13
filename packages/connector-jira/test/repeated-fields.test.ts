// Jira writes one changelog item per value of a multi-value field, and two custom fields can share
// a name. Each item of one change still gets its own id, built the same way by a poll and a
// webhook, since an id is unique within the trigger.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAnswer, type Delivery } from "@sous-run/connector";
import { jira } from "../src/index.js";

const SITE = "https://acme.atlassian.net";
const ANA = { accountId: "5b10ac8d82e05b22cc7d4ef5", accountType: "atlassian", displayName: "Ana Lima" };
const AT = "2026-12-12T10:00:00.000+0000";
const FIELDS = { summary: "Ship 1.2", status: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate" } }, labels: [], updated: AT };

/** A changelog item as the search gives it, with fieldId. */
const polledItem = (field: string, fieldId: string, to: string, toString: string) => ({
  field,
  fieldtype: fieldId.startsWith("customfield_") ? "custom" : "jira",
  fieldId,
  from: null,
  fromString: null,
  to,
  toString,
});

/** Two Fix Versions added in one edit: Jira gives one item for each. */
const TWO_VERSIONS = [polledItem("Fix Version", "fixVersions", "10100", "1.2"), polledItem("Fix Version", "fixVersions", "10101", "1.3")];
/** Two custom fields named Team, and one whose name has an accent. */
const TWO_TEAMS = [
  polledItem("Team", "customfield_10050", "1", "Red"),
  polledItem("Team", "customfield_10051", "2", "Blue"),
  polledItem("Équipe de revue", "customfield_10052", "3", "Ana"),
];
/** Two custom fields named Team, and a third whose name is the second's id suffix. */
const TEAM_AND_TEAM_2 = [
  polledItem("Team", "customfield_10050", "1", "Red"),
  polledItem("Team", "customfield_10051", "2", "Blue"),
  polledItem("Team:2", "customfield_10053", "4", "Green"),
];

let restore = () => {};
afterEach(() => restore());

/** The deliveries a poll gives for one change of these items, after a baseline on an empty project. */
async function polled(items: object[]): Promise<Delivery[]> {
  const index: unknown[] = [];
  const original = globalThis.fetch;
  restore = () => void (globalThis.fetch = original);
  globalThis.fetch = async () => Response.json({ issues: index, isLast: true });
  const settings = { site: SITE, api: "http://jira.test", project: "ENG" };
  const secrets = { JIRA_EMAIL: "sam@acme.test", JIRA_API_TOKEN: "test-token" };
  const baseline = await jira.poll({ settings, cursor: null, secrets });
  index.push({ id: "10007", key: "ENG-7", fields: FIELDS, changelog: { histories: [{ id: "5", author: ANA, created: AT, items }] } });
  const answer = await jira.poll({ settings, cursor: baseline.cursor, secrets });
  assert.deepEqual(checkAnswer("poll", answer), []);
  return answer.deliveries;
}

/** The deliveries a webhook gives for the same change, whose items have no fieldId. */
async function hooked(items: object[]): Promise<Delivery[]> {
  const body = {
    timestamp: Date.parse("2026-12-12T10:00:00.000Z"),
    webhookEvent: "jira:issue_updated",
    user: ANA,
    issue: { id: "10007", key: "ENG-7", fields: FIELDS },
    changelog: { id: 5, items: items.map(({ fieldId: _fieldId, ...item }: { fieldId?: string }) => item) },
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

for (const [what, items] of [
  ["two Fix Versions added in one edit", TWO_VERSIONS],
  ["two custom fields named Team and one named Équipe de revue", TWO_TEAMS],
  ["two custom fields named Team and one named Team:2", TEAM_AND_TEAM_2],
] as const) {
  test(`${what} give one unique id per item, the same from a poll and from a webhook`, async () => {
    const fromPoll = (await polled([...items])).map(({ id, kind }) => ({ id, kind }));
    const fromHook = (await hooked([...items])).map(({ id, kind }) => ({ id, kind }));
    assert.equal(fromPoll.length, items.length);
    assert.equal(new Set(fromPoll.map(({ id }) => id)).size, items.length, JSON.stringify(fromPoll));
    assert.deepEqual(fromHook, fromPoll);
  });
}
