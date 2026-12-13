// report: a note on the issue, the request it sends, and the items and answers it refuses.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportRequest } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { report } from "./helpers/call.js";
import { recording } from "./helpers/replay.js";

const it = recording("20-report.json");
const request = it.request as unknown as Omit<ReportRequest, "settings">;

test("report posts the text, the link and the mark as a note on the issue, with the token", async () => {
  const seen = await report(it.exchanges!, request, it.settings);
  assert.equal(seen.length, 1);
  const [post] = seen;
  const [exchange] = it.exchanges!;
  assert.equal(post?.method, exchange?.request.method);
  assert.equal(post?.path, exchange?.request.path);
  assert.equal(post?.headers["private-token"], "test-token");
  assert.match(String(post?.headers["content-type"]), /^application\/json/);
  assert.deepEqual(JSON.parse(post?.body ?? ""), exchange?.request.body);
});

test("report with no link posts the text and the mark", async () => {
  const { link: _link, ...plain } = request;
  const exchanges = [
    {
      request: { method: "POST", path: "/projects/acme%2Fapp/issues/3/notes" },
      response: { status: 201, body: { id: 511, body: plain.text } },
    },
  ];
  const [post] = await report(exchanges, plain);
  assert.deepEqual(JSON.parse(post?.body ?? ""), { body: "sous finished run r-1.\n\n<!-- sous -->" });
});

test("report refuses an item that is not GitLab's, and a run with no item, each with a sentence", async () => {
  const send = async (item: string | undefined) =>
    connector.report!({ ...request, item, settings: { api: "http://127.0.0.1:1" }, secrets: { GITLAB_TOKEN: "test-token" } });
  await assert.rejects(send("github:acme/app#3"), /not a GitLab item/);
  await assert.rejects(send("gitlab:acme/app"), /not a GitLab item/);
  await assert.rejects(send("gitlab:#3"), /not a GitLab item/);
  await assert.rejects(send(undefined), /no item/);
});

test("report turns GitLab's error answer into a sentence that names the status", async () => {
  const exchanges = [
    {
      request: { method: "POST", path: "/projects/acme%2Fapp/issues/3/notes" },
      response: { status: 404, body: { message: "404 Issue Not Found" } },
    },
  ];
  await assert.rejects(report(exchanges, request), (error: Error) => {
    assert.match(error.message, /GitLab answered 404/);
    assert.match(error.message, /Issue Not Found/);
    assert.doesNotMatch(error.message, /test-token/);
    return true;
  });
});
