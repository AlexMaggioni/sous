// Jira's webhooks carry the issue as the REST API's version 2 gives it: the description and a
// comment's body are wiki markup text, each `self` address is under /rest/api/2/, and a
// changelog item has field, fieldtype, from, fromString, to and toString, with no fieldId.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "@sous-run/connector";
import { jira } from "../src/index.js";
import { recording } from "./helpers/replay.js";

const SECRET = "test-secret";
const WEBHOOKS = ["04-receive-created.json", "05-receive-updated.json", "06-receive-comment.json", "07-receive-ignored.json", "09-receive-report-comment.json"];
const ITEM_KEYS = ["field", "fieldtype", "from", "fromString", "to", "toString"];

/** Every value under a key of that name, anywhere in a JSON value. */
function valuesOf(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((one) => valuesOf(one, key));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, one]) => [...(name === key ? [one] : []), ...valuesOf(one, key)]);
}

/** The deliveries a webhook body gives, with the secret in the address. */
async function deliveriesOf(body: unknown) {
  const answer = await jira.receive({
    settings: { site: "https://acme.atlassian.net" },
    headers: { "content-type": "application/json" },
    query: { secret: SECRET },
    body: Buffer.from(JSON.stringify(body)),
    secrets: { JIRA_WEBHOOK_SECRET: SECRET },
  });
  assert.deepEqual(checkAnswer("receive", answer), []);
  assert.equal(answer.accept, true);
  return answer.accept ? answer.deliveries : [];
}

for (const file of WEBHOOKS) {
  test(`${file} has the form of Jira's webhooks`, () => {
    const body = recording(file).body as { issue?: { fields?: { description?: unknown } }; changelog?: { items: object[] }; comment?: { body?: unknown } };
    const selves = valuesOf(body, "self");
    assert.ok(selves.length > 0);
    for (const self of selves) assert.match(String(self), /^https:\/\/acme\.atlassian\.net\/rest\/api\/2\//);
    const description = body.issue?.fields?.description;
    assert.ok(description === undefined || description === null || typeof description === "string", JSON.stringify(description));
    for (const item of body.changelog?.items ?? []) assert.deepEqual(Object.keys(item).sort(), [...ITEM_KEYS].sort());
    if (body.comment) assert.equal(typeof body.comment.body, "string");
  });
}

test("a created webhook's description text is the opened delivery's body", async () => {
  const body = recording("04-receive-created.json").body as { issue: { fields: { description: string } } };
  const [opened] = await deliveriesOf(body);
  assert.equal(opened.body, body.issue.fields.description);
  assert.ok(opened.body);
});

test("a webhook comment's wiki text is the delivery's body and its comment field", async () => {
  const body = recording("06-receive-comment.json").body as { comment: { body: string } };
  const [commented] = await deliveriesOf(body);
  assert.deepEqual({ body: commented.body, comment: commented.fields?.comment }, { body: body.comment.body, comment: body.comment.body });
});

test("a wiki comment whose last line is the report's mark is from a bot, whatever its line ends", async () => {
  const body = recording("06-receive-comment.json").body as { comment: object };
  for (const text of ["sous finished the run.\n\nReported by sous.", "sous finished the run.\r\n\r\nReported by sous.\r\n", "sous finished the run.\n\nReported by sous.\n\n"]) {
    const [commented] = await deliveriesOf({ ...body, comment: { ...body.comment, body: text } });
    assert.equal(commented.actor?.bot, true, JSON.stringify(text));
  }
  const [quoted] = await deliveriesOf({ ...body, comment: { ...body.comment, body: "Reported by sous.\n\nThis line came after it." } });
  assert.equal(quoted.actor?.bot, false);
});
