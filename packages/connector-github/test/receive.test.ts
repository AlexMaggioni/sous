// The receive verb: the X-Hub-Signature-256 proof, each that passes and each that fails, and the
// mapping of the issues and issue_comment webhooks.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { checkAnswer, type Delivery, type ReceiveAnswer } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { caseNames, provenHeaders, rawBody, readCase, runReceive, type Case } from "./helpers/cases.js";

const secret = "test-secret";

/** Calls receive with the headers and body as they are, and checks the answer's shape. */
async function receive(headers: Record<string, string>, body: Buffer, settings: Record<string, unknown> = {}): Promise<ReceiveAnswer> {
  const answer = await connector.receive({ settings, headers, query: {}, body, secrets: { GITHUB_WEBHOOK_SECRET: secret } });
  assert.deepEqual(checkAnswer("receive", answer), []);
  return answer;
}

/** The deliveries of an accepted answer. */
function accepted(answer: ReceiveAnswer): Delivery[] {
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: Delivery[] }).deliveries;
}

/** Receives a case's body with its event and delivery id, signed with the secret. */
async function receiveBody(one: Case, body: unknown, settings: Record<string, unknown> = {}): Promise<Delivery[]> {
  return accepted(await runReceive({ ...one, body, settings }));
}

const sign = (body: Buffer) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const labeled = readCase("11-receive-labeled.json");
const commented = readCase("18-receive-commented.json");

test("GitHub's own example signature passes the proof", async () => {
  // docs.github.com, "Validating webhook deliveries": this secret and payload give this signature.
  // The payload is not JSON, so the answer refuses the body, after the signature passed.
  const answer = await connector.receive({
    settings: {},
    headers: { "x-hub-signature-256": "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17", "x-github-event": "ping", "x-github-delivery": "d-1" },
    query: {},
    body: Buffer.from("Hello, World!", "utf8"),
    secrets: { GITHUB_WEBHOOK_SECRET: "It's a Secret to Everybody" },
  });
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /not JSON/);
  const wrong = await connector.receive({
    settings: {},
    headers: { "x-hub-signature-256": "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e18", "x-github-event": "ping", "x-github-delivery": "d-1" },
    query: {},
    body: Buffer.from("Hello, World!", "utf8"),
    secrets: { GITHUB_WEBHOOK_SECRET: "It's a Secret to Everybody" },
  });
  assert.match((wrong as { why: string }).why, /X-Hub-Signature-256/);
});

test("a webhook with a good signature is accepted", async () => {
  assert.equal(accepted(await receive(provenHeaders(labeled), rawBody(labeled))).length, 1);
});

test("a webhook with no signature is refused", async () => {
  const headers = provenHeaders(labeled);
  delete headers["x-hub-signature-256"];
  const answer = await receive(headers, rawBody(labeled));
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /X-Hub-Signature-256/);
});

test("a webhook signed with another secret is refused", async () => {
  const body = rawBody(labeled);
  const headers = { ...provenHeaders(labeled), "x-hub-signature-256": `sha256=${createHmac("sha256", "another").update(body).digest("hex")}` };
  assert.equal((await receive(headers, body)).accept, false);
});

test("a signature with one byte changed is refused", async () => {
  const headers = provenHeaders(labeled);
  const good = headers["x-hub-signature-256"];
  const last = good.at(-1) === "0" ? "1" : "0";
  assert.equal((await receive({ ...headers, "x-hub-signature-256": `${good.slice(0, -1)}${last}` }, rawBody(labeled))).accept, false);
});

test("a body with one byte changed is refused", async () => {
  const body = Buffer.from(rawBody(labeled));
  body[body.length - 2] ^= 1;
  assert.equal((await receive(provenHeaders(labeled), body)).accept, false);
});

test("a signature without its sha256= prefix, or shorter, is refused", async () => {
  const good = provenHeaders(labeled)["x-hub-signature-256"];
  for (const sent of [good.slice("sha256=".length), good.slice(0, -2), `${good}00`]) {
    assert.equal((await receive({ ...provenHeaders(labeled), "x-hub-signature-256": sent }, rawBody(labeled))).accept, false, sent);
  }
});

test("each recorded webhook is accepted with the deliveries it expects", async () => {
  for (const name of caseNames().filter((one) => one.includes("-receive-"))) {
    const one = readCase(name);
    const deliveries = accepted(await runReceive(one));
    const expected = (one.expect as { deliveries: Delivery[] }).deliveries;
    assert.deepEqual(deliveries.map(({ id, kind, item }) => ({ id, kind, item })), expected, name);
  }
});

test("a labeled webhook maps to a delivery with each field of 6.5, its id the delivery header", async () => {
  const [delivery] = accepted(await runReceive(labeled));
  assert.deepEqual(delivery, {
    id: "0b5f8e10-d93c-11ef-8a2b-1c2d3e4f5a02",
    source: "github",
    kind: "labeled",
    item: "github:acme/app#3",
    actor: { name: "octocat", bot: false },
    title: "Add a dark mode",
    body: "The page is too bright at night.",
    link: "https://github.com/acme/app/issues/3",
    at: "2026-12-13T12:00:00Z",
    labels: ["sous"],
    fields: { label: "sous", state: "open" },
    raw: labeled.body,
  });
});

test("each issues action maps to its kind and fields", async () => {
  const fieldsOf = async (name: string) => {
    const [{ kind, fields }] = accepted(await runReceive(readCase(name)));
    return { kind, fields };
  };
  assert.deepEqual(await fieldsOf("10-receive-opened.json"), { kind: "opened", fields: { state: "open" } });
  assert.deepEqual(await fieldsOf("12-receive-unlabeled.json"), { kind: "unlabeled", fields: { label: "bug", state: "open" } });
  assert.deepEqual(await fieldsOf("13-receive-assigned.json"), { kind: "assigned", fields: { assignee: "mona", state: "open" } });
  assert.deepEqual(await fieldsOf("14-receive-unassigned.json"), { kind: "unassigned", fields: { assignee: "mona", state: "open" } });
  assert.deepEqual(await fieldsOf("15-receive-closed.json"), { kind: "closed", fields: { state: "closed" } });
  assert.deepEqual(await fieldsOf("16-receive-reopened.json"), { kind: "reopened", fields: { state: "open" } });
  assert.deepEqual(await fieldsOf("17-receive-edited.json"), { kind: "updated", fields: { state: "open" } });
});

test("a new issue comment maps to commented, with the comment as body and field, and its own link and time", async () => {
  const [delivery] = accepted(await runReceive(commented));
  assert.deepEqual(delivery, {
    id: "0b5f8e10-d93c-11ef-8a2b-1c2d3e4f5a09",
    source: "github",
    kind: "commented",
    item: "github:acme/app#3",
    actor: { name: "mona", bot: false },
    title: "Add a dark mode",
    body: "Please start on this one.",
    link: "https://github.com/acme/app/issues/3#issuecomment-1081119451",
    at: "2026-12-13T12:00:00Z",
    labels: ["sous"],
    fields: { comment: "Please start on this one.", state: "open" },
    raw: commented.body,
  });
});

test("an edited or deleted comment, a ping and an event the connector does not map give no deliveries", async () => {
  const body = commented.body as Record<string, unknown>;
  assert.deepEqual(await receiveBody(commented, { ...body, action: "edited" }), []);
  assert.deepEqual(await receiveBody(commented, { ...body, action: "deleted" }), []);
  assert.deepEqual(accepted(await runReceive(readCase("19-receive-ping.json"))), []);
  const push = { ...labeled, headers: { ...labeled.headers, "x-github-event": "push" } };
  assert.deepEqual(accepted(await runReceive({ ...push, body: { ref: "refs/heads/main", repository: {}, sender: {} } })), []);
});

test("a webhook from an account GitHub flags as a bot has bot true", async () => {
  const body = labeled.body as Record<string, unknown>;
  const [delivery] = await receiveBody(labeled, { ...body, sender: { login: "renovate[bot]", id: 29139614, type: "Bot" } });
  assert.deepEqual(delivery.actor, { name: "renovate[bot]", bot: true });
});

test("a webhook from the login the self setting names has bot true", async () => {
  const [one] = await receiveBody(commented, commented.body, { self: "mona" });
  assert.deepEqual(one.actor, { name: "mona", bot: true });
  const [two] = await receiveBody(commented, commented.body, { self: ["someone", "mona"] });
  assert.deepEqual(two.actor, { name: "mona", bot: true });
  const [three] = await receiveBody(commented, commented.body, { self: "someone" });
  assert.deepEqual(three.actor, { name: "mona", bot: false });
});

test("a comment that holds the mark of a sous report has bot true", async () => {
  const body = commented.body as { comment: Record<string, unknown> };
  const comment = { ...body.comment, body: "The run started.\n\n<!-- sous -->" };
  const [delivery] = await receiveBody(commented, { ...body, comment });
  assert.equal(delivery.actor?.bot, true);
});

test("a webhook whose content type is a form gives the same deliveries as its JSON", async () => {
  const json = rawBody(labeled);
  const form = Buffer.from(new URLSearchParams({ payload: json.toString("utf8") }).toString(), "utf8");
  const headers = { ...provenHeaders(labeled), "content-type": "application/x-www-form-urlencoded", "x-hub-signature-256": sign(form) };
  const [fromForm] = accepted(await receive(headers, form));
  const [fromJson] = accepted(await runReceive(labeled));
  assert.deepEqual(fromForm, fromJson);
});

test("a signed body that is not JSON, or a mapped event with no delivery id, is refused", async () => {
  const text = Buffer.from("not json", "utf8");
  const bad = await receive({ ...provenHeaders(labeled), "x-hub-signature-256": sign(text) }, text);
  assert.equal(bad.accept, false);
  const headers = provenHeaders(labeled);
  delete headers["x-github-delivery"];
  const answer = await receive(headers, rawBody(labeled));
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /X-GitHub-Delivery/);
});

test("an issues webhook whose issue has no time, or a comment with none, is refused with a sentence", async () => {
  const issue = { ...(labeled.body as { issue: object }).issue, updated_at: undefined, created_at: undefined };
  const noIssueTime = await runReceive({ ...labeled, body: { ...(labeled.body as object), issue } });
  assert.deepEqual(checkAnswer("receive", noIssueTime), []);
  assert.equal(noIssueTime.accept, false);
  assert.match((noIssueTime as { why: string }).why, /updated_at/);
  const comment = { ...(commented.body as { comment: object }).comment, created_at: undefined };
  const noCommentTime = await runReceive({ ...commented, body: { ...(commented.body as object), comment } });
  assert.equal(noCommentTime.accept, false);
  assert.match((noCommentTime as { why: string }).why, /created_at/);
});
