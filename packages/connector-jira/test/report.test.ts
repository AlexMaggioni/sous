import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReportCall } from "@sous-run/connector";
import { jira } from "../src/index.js";
import { recording, replay, settingsOf } from "./helpers/replay.js";

let restore = () => {};
afterEach(() => restore());

const recorded = recording("08-report.json");
const call = (change: Partial<ReportCall> = {}): ReportCall => ({
  ...(recorded.request as unknown as ReportCall),
  settings: settingsOf("08-report.json"),
  secrets: recorded.secrets,
  ...change,
});

test("a report posts its text and link as a comment on the issue, in the Atlassian document format", async () => {
  const fake = replay(recorded.exchanges!);
  restore = fake.restore;
  await jira.report(call());
  assert.equal(fake.unused().length, 0);
  assert.equal(fake.sent.length, 1);
  const [sent] = fake.sent;
  assert.deepEqual({ method: sent.method, path: sent.path, body: sent.body }, recorded.exchanges![0].request);
  assert.equal(sent.headers.authorization, `Basic ${Buffer.from("sam@acme.test:test-token").toString("base64")}`);
  assert.equal(sent.headers["content-type"], "application/json");
});

test("a report's comment ends with the mark that tells a poll and a webhook sous wrote it", async () => {
  const fake = replay(recorded.exchanges!);
  restore = fake.restore;
  await jira.report(call());
  const doc = (fake.sent[0].body as { body: { content: unknown[] } }).body;
  assert.deepEqual(doc.content.at(-1), { type: "paragraph", content: [{ type: "text", text: "Reported by sous." }] });
});

test("a report without a link posts the text alone", async () => {
  const fake = replay([{ request: { method: "POST", path: "/rest/api/3/issue/ENG-3/comment" }, response: { status: 201, body: {} } }]);
  restore = fake.restore;
  const { link: _link, ...rest } = call();
  await jira.report({ ...rest, status: "started", text: "sous started run r-1." });
  assert.deepEqual(fake.sent[0].body, {
    body: {
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "sous started run r-1." }] },
        { type: "paragraph", content: [{ type: "text", text: "Reported by sous." }] },
      ],
    },
  });
});

test("a report on an item that is not Jira's fails with a sentence and sends nothing", async () => {
  const fake = replay([]);
  restore = fake.restore;
  await assert.rejects(jira.report(call({ item: "github:acme/app#3" })), /jira:/);
  const { item: _item, ...rest } = call();
  await assert.rejects(jira.report(rest), /item/);
  assert.equal(fake.sent.length, 0);
});

test("a report Jira refuses fails with the status", async () => {
  const fake = replay([{ request: { method: "POST", path: "/rest/api/3/issue/ENG-3/comment" }, response: { status: 404, body: { errorMessages: ["Issue does not exist"] } } }]);
  restore = fake.restore;
  await assert.rejects(jira.report(call()), /404/);
});

test("a report whose settings lack the site fails with a sentence", async () => {
  await assert.rejects(jira.report(call({ settings: {} })), /site/);
});
