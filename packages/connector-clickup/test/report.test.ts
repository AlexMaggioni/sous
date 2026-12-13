// The ClickUp connector's report: a comment on the task a delivery named.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReportCall } from "@sous-run/connector";
import { clickup } from "../src/index.js";
import { recording, replay, type Exchange, type Replay } from "./helpers/replay.js";

const servers: Replay[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

/** Runs the connector's report of the recorded case, with changes to its request. */
async function report(exchanges: Exchange[], change: Partial<ReportCall> = {}) {
  const recorded = recording("20-report-done.json");
  const server = await replay(exchanges);
  servers.push(server);
  const call = { ...(recorded.request as unknown as ReportCall), settings: { api: server.api }, secrets: recorded.secrets, ...change };
  const answer = await clickup.report!(call);
  return { answer, server };
}

test("a report posts its text and link as a comment on the task, with the token", async () => {
  const recorded = recording("20-report-done.json");
  const { server } = await report(recorded.exchanges!);
  assert.deepEqual(server.unmatched, []);
  assert.equal(server.seen.length, 1);
  const [seen] = server.seen;
  assert.equal(seen!.method, "POST");
  assert.equal(seen!.path, "/v2/task/86c1aaa01/comment");
  assert.equal(seen!.headers.authorization, "pk_test_token");
  assert.match(String(seen!.headers["content-type"]), /^application\/json/);
  assert.deepEqual(JSON.parse(seen!.body), recorded.exchanges![0]!.request.body);
});

test("a report with no link posts its text alone", async () => {
  const path = "/v2/task/86c1aaa01/comment";
  const { server } = await report(
    [{ request: { method: "POST", path }, response: { status: 200, body: { id: "1", hist_id: "2", date: 1765620900000 } } }],
    { link: undefined, text: "sous could not finish the run." },
  );
  assert.deepEqual(JSON.parse(server.seen[0]!.body), { comment_text: "sous could not finish the run.\nReported by sous.", notify_all: false });
});

test("a report on an item of another service fails with a sentence, and calls nothing", async () => {
  const pending = report([], { item: "github:acme/app#12" });
  await assert.rejects(pending, /github:acme\/app#12.*not a ClickUp task/);
  assert.equal(servers.at(-1)!.seen.length, 0);
});

test("a report with no item fails with a sentence", async () => {
  await assert.rejects(report([], { item: undefined }), /no item/);
  await assert.rejects(report([], { item: "clickup:" }), /not a ClickUp task/);
});

test("an answer of the API other than 200 fails the report with a sentence that names it", async () => {
  const path = "/v2/task/86c1aaa01/comment";
  await assert.rejects(
    report([{ request: { method: "POST", path }, response: { status: 404, body: { err: "Task not found", ECODE: "ITEM_013" } } }]),
    /ClickUp answered 404 to the comment on task 86c1aaa01: Task not found/,
  );
});

test("the connector asks for the token on poll and report, and the webhook secret on receive", () => {
  assert.deepEqual(clickup.secrets, { poll: ["CLICKUP_TOKEN"], receive: ["CLICKUP_WEBHOOK_SECRET"], report: ["CLICKUP_TOKEN"] });
  assert.equal(clickup.name, "clickup");
});
