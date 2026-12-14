import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type ReceiveAnswer } from "@sous-run/connector";
import { jira } from "../src/index.js";
import { recording } from "./helpers/replay.js";

const SECRET = "test-secret";
const SECRETS = { JIRA_WEBHOOK_SECRET: SECRET };
const SETTINGS = { site: "https://acme.atlassian.net" };

/** Receives a body with the query given, as sous hands a webhook to the connector. */
async function receive(body: unknown, query: Record<string, string>, settings: Record<string, unknown> = SETTINGS): Promise<ReceiveAnswer> {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const answer = await jira.receive({ settings, headers: { "content-type": "application/json" }, query, body: Buffer.from(raw), secrets: SECRETS });
  assert.deepEqual(checkAnswer("receive", answer), []);
  return answer;
}

/** The deliveries of an accepted answer. */
function accepted(answer: ReceiveAnswer) {
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return answer.accept ? answer.deliveries : [];
}

const CASES = ["04-receive-created.json", "05-receive-updated.json", "06-receive-comment.json", "07-receive-ignored.json", "09-receive-report-comment.json", "10-receive-reassigned.json"];

for (const file of CASES) {
  test(`${file} with the secret in the address is accepted and mapped`, async () => {
    const recorded = recording(file);
    const deliveries = accepted(await receive(recorded.body, { secret: SECRET }));
    assert.deepEqual(deliveries.map(({ id, kind, item }) => ({ id, kind, item })), recorded.expect?.deliveries);
  });
}

test("a webhook gives the same id as the poll for the same event", async () => {
  const polled = new Set(recording("02-events.json").expect!.deliveries!.map((delivery) => delivery.id));
  for (const file of ["04-receive-created.json", "05-receive-updated.json", "06-receive-comment.json"]) {
    for (const delivery of accepted(await receive(recording(file).body, { secret: SECRET }))) assert.ok(polled.has(delivery.id), delivery.id);
  }
});

test("a webhook's delivery has the actor, title, link, labels, fields and the payload as raw", async () => {
  const body = recording("05-receive-updated.json").body;
  const [labeled, assigned] = accepted(await receive(body, { secret: SECRET }));
  assert.deepEqual(
    { actor: labeled.actor, title: labeled.title, link: labeled.link, labels: labeled.labels, fields: labeled.fields, at: labeled.at, source: labeled.source },
    {
      actor: { name: "Ana Lima", bot: false },
      title: "Add a dark mode",
      link: "https://acme.atlassian.net/browse/ENG-3",
      labels: ["sous"],
      fields: { label: "sous", state: "To Do" },
      at: "2026-12-11T10:05:00.000+00:00",
      source: "jira",
    },
  );
  assert.deepEqual(assigned.fields, { assignee: "Ana Lima", state: "To Do" });
  assert.deepEqual(labeled.raw, body);
  const [comment] = accepted(await receive(recording("06-receive-comment.json").body, { secret: SECRET }));
  assert.deepEqual(
    { body: comment.body, fields: comment.fields, at: comment.at },
    { body: "Please start on this.", fields: { comment: "Please start on this.", state: "In Progress" }, at: "2026-12-11T12:00:00.000+00:00" },
  );
});

test("a webhook without the secret in its address is refused", async () => {
  const answer = await receive(recording("05-receive-updated.json").body, {});
  assert.equal(answer.accept, false);
  assert.match(answer.accept ? "" : answer.why, /secret/);
});

test("a webhook with a wrong secret, one byte changed, or a longer one is refused", async () => {
  const body = recording("05-receive-updated.json").body;
  const oneByte = `${SECRET.slice(0, -1)}${String.fromCharCode(SECRET.charCodeAt(SECRET.length - 1) ^ 1)}`;
  for (const secret of ["wrong", oneByte, `${SECRET}x`, ""]) {
    const answer = await receive(body, { secret });
    assert.equal(answer.accept, false, secret);
    assert.ok(!answer.accept && answer.why.length > 0);
  }
});

test("a body that is not JSON is refused", async () => {
  const answer = await receive("not json", { secret: SECRET });
  assert.equal(answer.accept, false);
});

const ana = { accountId: "5b10ac8d82e05b22cc7d4ef5", accountType: "atlassian", displayName: "Ana Lima" };
const issue = (status: { id: string; name: string; key: string }) => ({
  id: "10003",
  key: "ENG-3",
  fields: { summary: "Add a dark mode", labels: ["sous"], updated: "2026-12-11T11:00:00.000+0000", status: { id: status.id, name: status.name, statusCategory: { key: status.key } } },
});
const updated = (items: unknown[], status: { id: string; name: string; key: string }, user: unknown = ana) => ({
  timestamp: 1796986800000,
  webhookEvent: "jira:issue_updated",
  issue_event_type_name: "issue_generic",
  user,
  issue: issue(status),
  changelog: { id: 10032, items },
});
const item = (field: string, from: string | null, fromString: string | null, to: string | null, toString: string | null) => ({ field, fieldtype: "jira", from, fromString, to, toString });
const DONE = { id: "10001", name: "Done", key: "done" };
const PROGRESS = { id: "3", name: "In Progress", key: "indeterminate" };

test("a webhook's status change to a done status is closed, and one that clears the resolution is reopened", async () => {
  const closed = accepted(await receive(updated([item("resolution", null, null, "10000", "Done"), item("status", "1", "To Do", "10001", "Done")], DONE), { secret: SECRET }));
  assert.deepEqual(closed.map(({ id, kind, fields }) => ({ id, kind, fields })), [{ id: "history:10032:status", kind: "closed", fields: { state: "Done" } }]);
  const reopened = accepted(await receive(updated([item("status", "10001", "Done", "3", "In Progress"), item("resolution", "10000", "Done", null, null)], PROGRESS), { secret: SECRET }));
  assert.deepEqual(reopened.map(({ kind }) => kind), ["reopened"]);
  const moved = accepted(await receive(updated([item("status", "1", "To Do", "3", "In Progress")], PROGRESS), { secret: SECRET }));
  assert.deepEqual(moved.map(({ kind, fields }) => ({ kind, fields })), [{ kind: "updated", fields: { state: "In Progress" } }]);
});

test("a webhook's labels and assignee changes give one delivery per label, and unassigned", async () => {
  const deliveries = accepted(
    await receive(updated([item("labels", null, "bug triage", null, "bug sous ui"), item("assignee", ana.accountId, "Ana Lima", null, null)], PROGRESS), { secret: SECRET }),
  );
  assert.deepEqual(
    deliveries.map(({ id, kind, fields }) => ({ id, kind, fields })),
    [
      { id: "history:10032:unlabeled:triage", kind: "unlabeled", fields: { label: "triage", state: "In Progress" } },
      { id: "history:10032:labeled:sous", kind: "labeled", fields: { label: "sous", state: "In Progress" } },
      { id: "history:10032:labeled:ui", kind: "labeled", fields: { label: "ui", state: "In Progress" } },
      { id: "history:10032:assignee", kind: "unassigned", fields: { assignee: "Ana Lima", state: "In Progress" } },
    ],
  );
});

test("an issue_updated webhook that carries a comment gives the comment's delivery", async () => {
  const comment = recording("06-receive-comment.json").body as { comment: unknown };
  const body = { ...updated([], PROGRESS), issue_event_type_name: "issue_commented", comment: comment.comment };
  delete (body as { changelog?: unknown }).changelog;
  const deliveries = accepted(await receive(body, { secret: SECRET }));
  assert.deepEqual(deliveries.map(({ id, kind }) => ({ id, kind })), [{ id: "comment:10100", kind: "commented" }]);
});

test("a webhook from an app account, or from the account in settings, is from a bot", async () => {
  const app = { accountId: "557058:f58", accountType: "app", displayName: "Automation for Jira" };
  const [byApp] = accepted(await receive(updated([item("labels", null, "", null, "sous")], PROGRESS, app), { secret: SECRET }));
  assert.deepEqual(byApp.actor, { name: "Automation for Jira", bot: true });
  const [byAna] = accepted(await receive(updated([item("labels", null, "", null, "sous")], PROGRESS), { secret: SECRET }, { ...SETTINGS, account: ana.accountId }));
  assert.deepEqual(byAna.actor, { name: "Ana Lima", bot: true });
});

test("a webhook whose settings lack the site fails with a sentence", async () => {
  await assert.rejects(
    jira.receive({ settings: {}, headers: {}, query: { secret: SECRET }, body: Buffer.from("{}"), secrets: SECRETS }),
    /site/,
  );
});

test("a webhook whose issue lacks its creation time takes the time Jira sent it", async () => {
  const body = { timestamp: Date.UTC(2026, 11, 11, 10, 0, 30), webhookEvent: "jira:issue_created", user: ana, issue: { id: "10009", key: "ENG-9", fields: { summary: "No time" } } };
  const [opened] = accepted(await receive(body, { secret: SECRET }));
  assert.deepEqual({ id: opened.id, at: opened.at }, { id: "opened:10009", at: "2026-12-11T10:00:30.000Z" });
});

const owner = { accountId: "712020:aa11bb22-cc33-dd44-ee55-ff6677889900", accountType: "atlassian", displayName: "Sam Diaz" };

test("a webhook from the token's own user that is not a sous comment is not from a bot", async () => {
  const [labeled] = accepted(await receive(updated([item("labels", null, "", null, "sous")], PROGRESS, owner), { secret: SECRET }));
  assert.deepEqual(labeled.actor, { name: "Sam Diaz", bot: false });
  const comment = recording("06-receive-comment.json").body as { comment: { author: unknown } };
  const [commented] = accepted(await receive({ ...comment, comment: { ...comment.comment, author: owner } }, { secret: SECRET }));
  assert.deepEqual(commented.actor, { name: "Sam Diaz", bot: false });
});

test("a webhook comment that carries the report's mark is from a bot", async () => {
  const [created] = accepted(await receive(recording("09-receive-report-comment.json").body, { secret: SECRET }));
  assert.deepEqual({ actor: created.actor, body: created.body }, { actor: { name: "Sam Diaz", bot: true }, body: "sous finished the run.\n\nReported by sous." });
  const reported = (recording("09-receive-report-comment.json").body as { comment: unknown }).comment;
  const body = { ...updated([], PROGRESS, owner), issue_event_type_name: "issue_commented", comment: reported };
  delete (body as { changelog?: unknown }).changelog;
  const [commented] = accepted(await receive(body, { secret: SECRET }));
  assert.deepEqual(commented.actor, { name: "Sam Diaz", bot: true });
});

test("a webhook whose issue has no status takes the state from its changelog, and a status change that sets the resolution is closed", async () => {
  const withoutStatus = (items: unknown[]) => {
    const body = updated(items, DONE);
    const { status: _status, ...fields } = body.issue.fields;
    return { ...body, issue: { ...body.issue, fields } };
  };
  const closing = [item("resolution", null, null, "10000", "Done"), item("status", "1", "To Do", "10001", "Done"), item("labels", null, "", null, "shipped")];
  const closed = accepted(await receive(withoutStatus(closing), { secret: SECRET }));
  assert.deepEqual(
    closed.map(({ id, kind, fields }) => ({ id, kind, fields })),
    [
      { id: "history:10032:status", kind: "closed", fields: { state: "Done" } },
      { id: "history:10032:labeled:shipped", kind: "labeled", fields: { label: "shipped", state: "Done" } },
    ],
  );
  const reopened = accepted(await receive(withoutStatus([item("status", "10001", "Done", "3", "In Progress"), item("resolution", "10000", "Done", null, null)]), { secret: SECRET }));
  assert.deepEqual(reopened.map(({ kind, fields }) => ({ kind, fields })), [{ kind: "reopened", fields: { state: "In Progress" } }]);
});
