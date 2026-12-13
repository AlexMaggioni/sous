// The report verb: a comment on the item's issue, with the link, and an error for an item that is
// not a GitHub issue.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportRequest } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { readCase, runReport } from "./helpers/cases.js";
import { replay } from "./helpers/replay.js";

const recorded = readCase("30-report-comment.json");
const request = recorded.request as Omit<ReportRequest, "settings">;
const token = { GITHUB_TOKEN: "test-token" };

test("a report posts its text and link as a comment on the item's issue", async () => {
  const seen = await runReport(recorded);
  const [exchange] = recorded.exchanges!;
  assert.deepEqual(seen.map(({ method, path, matched }) => ({ method, path, matched })), [{ method: "POST", path: exchange.request.path, matched: true }]);
  assert.deepEqual(JSON.parse(seen[0].body), exchange.request.body);
  assert.equal(seen[0].headers.authorization, "Bearer test-token");
  assert.equal(seen[0].headers["content-type"], "application/json");
  assert.equal(seen[0].headers.accept, "application/vnd.github+json");
});

test("a report with no link posts its text alone, with the mark", async () => {
  const { link: _link, ...rest } = request;
  const exchange = { ...recorded.exchanges![0], request: { ...recorded.exchanges![0].request, body: { body: "The run started.\n\n<!-- sous -->" } } };
  const seen = await runReport({ ...recorded, request: { ...rest, status: "started", text: "The run started." }, exchanges: [exchange] });
  assert.deepEqual(JSON.parse(seen[0].body), { body: "The run started.\n\n<!-- sous -->" });
});

test("a report whose item is not a GitHub issue is an error with a sentence", async () => {
  for (const item of ["gitlab:acme/app#3", "github:acme#3", "github:acme/app#x", "github:acme/app"]) {
    await assert.rejects(
      connector.report({ ...request, item, settings: { api: "http://127.0.0.1:1" }, secrets: token }),
      (error: Error) => error.message.includes(item) && /github:owner\/repo#12/.test(error.message),
      item,
    );
  }
});

test("a report with no item is an error with a sentence", async () => {
  const { item: _item, ...rest } = request;
  await assert.rejects(connector.report({ ...rest, settings: { api: "http://127.0.0.1:1" }, secrets: token }), /no item/);
});

test("a comment GitHub refuses is an error that says what it answered", async () => {
  const server = await replay([
    { request: { method: "POST", path: "/repos/acme/app/issues/3/comments" }, response: { status: 403, body: { message: "Resource not accessible by personal access token" } } },
  ]);
  try {
    await assert.rejects(
      connector.report({ ...request, settings: { api: server.api }, secrets: token }),
      (error: Error) => /403/.test(error.message) && /Resource not accessible/.test(error.message),
    );
  } finally {
    await server.close();
  }
});
