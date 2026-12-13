// report posts a run's news as a comment on the Linear issue its trigger started from.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportCall } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { loadCase, startReplay, type Exchange, type Replay } from "./helpers/replay.js";

/** Runs report against the exchanges, and answers the requests the server got. */
async function report(exchanges: Exchange[], change: Partial<ReportCall> = {}): Promise<Replay> {
  const recorded = loadCase("12-report.json");
  const replay = await startReplay(exchanges);
  try {
    await connector.report!({ ...recorded.request, settings: { api: replay.api }, secrets: recorded.secrets, ...change });
    return replay;
  } finally {
    await replay.close();
  }
}

function answer(body: unknown, status = 200): Exchange {
  return { request: { method: "POST", path: "/graphql" }, response: { status, body } };
}

test("a report posts the text and the link as a comment on the issue", async () => {
  const recorded = loadCase("12-report.json");
  const replay = await report(recorded.exchanges);
  assert.equal(replay.requests.length, 1);
  assert.equal(replay.requests[0]!.method, "POST");
  assert.equal(replay.requests[0]!.path, "/graphql");
  assert.equal(replay.requests[0]!.headers.authorization, "lin_api_test");
  assert.match(String(replay.requests[0]!.headers["content-type"]), /^application\/json/);
  assert.deepEqual(replay.requests[0]!.body, recorded.exchanges[0].request.body);
});

test("a report with no link posts the text and the mark", async () => {
  const recorded = loadCase("12-report.json");
  const replay = await report(recorded.exchanges, { link: undefined });
  assert.equal((replay.requests[0]!.body as { variables: { body: string } }).variables.body, "The run finished.\n\nReported by sous.");
});

test("a report on another service's item, or on no item, is refused with a sentence and sends nothing", async () => {
  const recorded = loadCase("12-report.json");
  const replay = await startReplay(recorded.exchanges);
  try {
    const call = { ...recorded.request, settings: { api: replay.api }, secrets: recorded.secrets };
    await assert.rejects(async () => connector.report!({ ...call, item: "github:acme/app#3" }), /github:acme\/app#3.*not a Linear issue/);
    await assert.rejects(async () => connector.report!({ ...call, item: "linear:not an issue" }), /not a Linear issue/);
    await assert.rejects(async () => connector.report!({ ...call, item: undefined }), /no item/);
    assert.equal(replay.requests.length, 0);
  } finally {
    await replay.close();
  }
});

test("Linear's refusal of a comment is an error with its sentence", async () => {
  await assert.rejects(report([answer({ data: null, errors: [{ message: "Entity not found: Issue" }] })]), /Entity not found: Issue/);
  await assert.rejects(report([answer({ errors: [{ message: "Authentication required, not authenticated" }] }, 401)]), /Authentication required/);
  await assert.rejects(report([answer({ data: { commentCreate: { success: false, comment: null } } })]), /did not create the comment/);
  await assert.rejects(report([answer("Bad gateway", 502)]), /502/);
});

test("a report to an address that answers nothing says Linear could not be reached", async () => {
  const replay = await startReplay([]);
  await replay.close();
  const recorded = loadCase("12-report.json");
  await assert.rejects(
    async () => connector.report!({ ...recorded.request, settings: { api: replay.api }, secrets: recorded.secrets }),
    /could not be reached/,
  );
});
