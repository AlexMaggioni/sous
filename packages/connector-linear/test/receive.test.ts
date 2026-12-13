// receive checks a Linear webhook's signature and maps its payload to deliveries.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type Delivery, type ReceiveAnswer } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { idsOf, loadCase, sign } from "./helpers/replay.js";

const SECRET = "lin_wh_test";
const RECEIVE_CASES = [
  "04-receive-opened.json",
  "05-receive-labeled.json",
  "06-receive-unlabeled.json",
  "07-receive-assigned.json",
  "08-receive-closed.json",
  "09-receive-reopened.json",
  "10-receive-updated.json",
  "11-receive-commented.json",
];

/** Calls receive with the body as given, and checks the answer's shape. */
async function receive(body: Buffer, headers: Record<string, string>, settings: Record<string, unknown> = {}): Promise<ReceiveAnswer> {
  const answer = await connector.receive!({ settings, headers, query: {}, body, secrets: { LINEAR_WEBHOOK_SECRET: SECRET } });
  assert.deepEqual(checkAnswer("receive", answer), []);
  return answer;
}

/** Calls receive with the payload, signed with the secret. */
async function receiveSigned(payload: unknown, settings: Record<string, unknown> = {}): Promise<ReceiveAnswer> {
  const body = Buffer.from(JSON.stringify(payload));
  return receive(body, { "linear-event": "Issue", "linear-signature": sign(body, SECRET) }, settings);
}

function deliveriesOf(answer: ReceiveAnswer): Delivery[] {
  assert.ok(answer.accept, `refused: ${answer.accept ? "" : answer.why}`);
  return answer.deliveries;
}

function only(answer: ReceiveAnswer): Delivery {
  const deliveries = deliveriesOf(answer);
  assert.equal(deliveries.length, 1);
  return deliveries[0]!;
}

for (const file of RECEIVE_CASES) {
  test(`the recorded ${file} webhook, signed, gives its delivery`, async () => {
    const recorded = loadCase(file);
    const body = Buffer.from(JSON.stringify(recorded.body));
    const answer = await receive(body, { ...recorded.headers, "linear-signature": sign(body, SECRET) }, recorded.settings);
    assert.deepEqual(idsOf(deliveriesOf(answer)), recorded.expect.deliveries);
  });
}

test("each kind of a webhook gives its fields, the issue's state and labels, and the event's time", async () => {
  const opened = only(await receiveSigned(loadCase("04-receive-opened.json").body));
  assert.deepEqual({ ...opened, raw: undefined }, {
    id: "e30c0de0-0000-4000-8000-000000000030:opened",
    source: "linear", kind: "opened", item: "linear:ENG-30",
    actor: { name: "Ada Lovelace", bot: false },
    title: "Export to CSV", body: "Users want a CSV export.",
    link: "https://linear.app/acme/issue/ENG-30/export-to-csv",
    at: "2026-12-12T10:00:00.000Z", labels: [],
    fields: { state: "Todo" },
    raw: undefined,
  });
  assert.deepEqual(opened.raw, loadCase("04-receive-opened.json").body);

  const labeled = only(await receiveSigned(loadCase("05-receive-labeled.json").body));
  assert.deepEqual(labeled.fields, { label: "sous", state: "Todo" });
  assert.deepEqual(labeled.labels, ["sous"]);
  assert.equal(labeled.at, "2026-12-12T10:05:00.000Z");

  // Linear's update names the removed label's id only, so the field gives the id.
  const unlabeled = only(await receiveSigned(loadCase("06-receive-unlabeled.json").body));
  assert.deepEqual(unlabeled.fields, { label: "1abe1b09-0000-4000-8000-000000000002", state: "Todo" });

  assert.deepEqual(only(await receiveSigned(loadCase("07-receive-assigned.json").body)).fields, { assignee: "Grace Hopper", state: "Todo" });
  assert.deepEqual(only(await receiveSigned(loadCase("08-receive-closed.json").body)).fields, { state: "Done" });
  assert.deepEqual(only(await receiveSigned(loadCase("09-receive-reopened.json").body)).fields, { state: "In Progress" });
  assert.deepEqual(only(await receiveSigned(loadCase("10-receive-updated.json").body)).fields, { state: "Todo" });

  const commented = only(await receiveSigned(loadCase("11-receive-commented.json").body));
  assert.deepEqual({ ...commented, raw: undefined }, {
    id: "c0111e00-0000-4000-8000-000000000030:commented",
    source: "linear", kind: "commented", item: "linear:ENG-30",
    actor: { name: "Grace Hopper", bot: false },
    title: "Export to CSV", body: "I can take this.",
    link: "https://linear.app/acme/issue/ENG-30/export-to-csv#comment-c0111e00",
    at: "2026-12-12T10:11:00.000Z",
    fields: { comment: "I can take this." },
    raw: undefined,
  });
});

test("an update that changes a label and the assignee at once gives a delivery for each", async () => {
  const payload = loadCase("07-receive-assigned.json").body;
  payload.data.labels = [{ id: "label-sous", name: "sous", color: "#bb87fc", parentId: null }];
  payload.data.labelIds = ["label-sous"];
  payload.updatedFrom.labelIds = [];
  const kinds = deliveriesOf(await receiveSigned(payload)).map((delivery) => delivery.kind);
  assert.deepEqual(kinds, ["labeled", "assigned"]);
});

test("a comment payload with no issue object takes its item from the payload's address", async () => {
  // The shape of the example in Linear's webhook docs, which gives only issueId.
  const payload = {
    action: "create",
    actor: { id: "2e6eea91-1111-0000-9486-acea0603064d", type: "user", name: "Linear Orbit", email: "orbit@linear.app", url: "https://linear.app/company/profiles/orbit" },
    createdAt: "2023-02-10T19:22:20.508Z",
    data: { id: "2174add1-f7c8-44e3-bbf3-2d60b5ea8bc9", createdAt: "2023-02-10T19:22:20.508Z", updatedAt: "2023-02-10T19:22:20.508Z", archivedAt: null, body: "Indeed, I think so.", edited: false, issueId: "539068e2-ae88-4d09-bd75-22eb4a59612f", userId: "aacdca22-6266-4c0a-ab3c-8fa70a26765c" },
    type: "Comment",
    url: "https://linear.app/issue/LIN-1778/foo-bar#comment-77217de3-fb52-4dad-bb9a-b356beb93de8",
    organizationId: "c5d8c3e6-0000-4000-8000-000000000000",
    webhookTimestamp: 1676056940508,
    webhookId: "000042e3-d123-4980-b49f-8e140eef9329",
  };
  const commented = only(await receiveSigned(payload));
  assert.equal(commented.item, "linear:LIN-1778");
  assert.equal(commented.kind, "commented");
  assert.equal(commented.title, undefined);
});

test("an event by the account settings.user names, by an app or by an integration is a bot's", async () => {
  const payload = loadCase("05-receive-labeled.json").body;
  assert.deepEqual(only(await receiveSigned(payload, { user: payload.actor.id })).actor, { name: "Ada Lovelace", bot: true });
  assert.deepEqual(only(await receiveSigned(payload, { user: "someone-else" })).actor, { name: "Ada Lovelace", bot: false });
  payload.actor = { id: "app-1", name: "Zapier", type: "oauthClient" };
  assert.deepEqual(only(await receiveSigned(payload)).actor, { name: "Zapier", bot: true });
  payload.actor = { id: "integration-1", service: "github", type: "integration" };
  assert.deepEqual(only(await receiveSigned(payload)).actor, { name: "github", bot: true });
  payload.actor = null;
  assert.equal(only(await receiveSigned(payload)).actor, undefined);

  const comment = loadCase("11-receive-commented.json").body;
  comment.data.botActor = "GitHub";
  assert.equal(only(await receiveSigned(comment)).actor?.bot, true);
});

test("a webhook proved by a correct signature is accepted, and a missing or wrong one is refused", async () => {
  const body = Buffer.from(JSON.stringify(loadCase("05-receive-labeled.json").body));
  const good = sign(body, SECRET);
  assert.equal((await receive(body, { "linear-signature": good })).accept, true);

  const refusals: [string, Buffer, Record<string, string>][] = [
    ["missing", body, {}],
    ["empty", body, { "linear-signature": "" }],
    ["signed with another secret", body, { "linear-signature": sign(body, "another") }],
    ["one byte of the signature changed", body, { "linear-signature": (good[0] === "0" ? "1" : "0") + good.slice(1) }],
    ["one byte of the body changed", Buffer.from(body.toString().replace("Ada", "Adb")), { "linear-signature": good }],
    ["too short", body, { "linear-signature": good.slice(2) }],
    ["not hex", body, { "linear-signature": "z".repeat(64) }],
  ];
  for (const [what, sent, headers] of refusals) {
    const answer = await receive(sent, headers);
    assert.equal(answer.accept, false, what);
    assert.match(answer.accept ? "" : answer.why, /signature/i, what);
  }
});

test("a signed body that is not JSON is refused", async () => {
  const body = Buffer.from("not json");
  const answer = await receive(body, { "linear-signature": sign(body, SECRET) });
  assert.equal(answer.accept, false);
});

test("a webhook with an old timestamp is still accepted", async () => {
  const payload = loadCase("04-receive-opened.json").body;
  payload.webhookTimestamp = 0;
  assert.equal(deliveriesOf(await receiveSigned(payload)).length, 1);
});

test("an event the connector does not map is accepted with no deliveries", async () => {
  const removed = loadCase("04-receive-opened.json").body;
  removed.action = "remove";
  assert.deepEqual(await receiveSigned(removed), { accept: true, deliveries: [] });
  const label = { action: "create", actor: null, createdAt: "2026-12-12T10:00:00.000Z", data: { id: "label-1", name: "sous" }, type: "IssueLabel", url: "https://linear.app/acme/settings/labels", organizationId: "org", webhookId: "hook", webhookTimestamp: 1 };
  assert.deepEqual(await receiveSigned(label), { accept: true, deliveries: [] });
  const quiet = loadCase("10-receive-updated.json").body;
  quiet.updatedFrom = { updatedAt: quiet.updatedFrom.updatedAt, sortOrder: 3 };
  assert.deepEqual(await receiveSigned(quiet), { accept: true, deliveries: [] });
});

test("with a team set, an event on another team's issue gives no deliveries", async () => {
  const payload = loadCase("05-receive-labeled.json").body;
  assert.deepEqual(await receiveSigned(payload, { team: "OPS" }), { accept: true, deliveries: [] });
  assert.equal(deliveriesOf(await receiveSigned(payload, { team: "eng" })).length, 1);
});
