// The review's warnings on poll and webhooks: a duplicate is closed, a label known only by its id
// still counts, an issue's creation gives only `opened`, and a key that cannot be a header says so.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { loadCase, sign, startReplay } from "./helpers/replay.js";
import { makeIssue, startStandIn, type Entry } from "./helpers/standin.js";

const CURSOR = "2026-12-13T09:00:00.000Z";
const ADA = { id: "ada", name: "Ada", app: false };

function entry(id: string, createdAt: string, changes: Record<string, unknown>): Record<string, unknown> {
  return {
    id, createdAt, actor: ADA, botActor: null, addedLabels: null, addedLabelIds: null, removedLabels: null, removedLabelIds: null,
    fromState: null, toState: null, toAssignee: null, fromTitle: null, toTitle: null, updatedDescription: null, ...changes,
  };
}

/** Polls one issue with the history entries given, from CURSOR, and answers the deliveries. */
async function pollIssue(createdAt: string, history: Record<string, unknown>[]): Promise<Delivery[]> {
  const issue = makeIssue(1, createdAt);
  issue.history = history as Entry[];
  issue.updatedAt = [createdAt, ...history.map((one) => one.createdAt as string)].sort().at(-1)!;
  const standIn = await startStandIn([issue], []);
  try {
    const answer = await connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor: CURSOR, secrets: { LINEAR_API_KEY: "lin_api_test" } });
    return answer.deliveries;
  } finally {
    await standIn.close();
  }
}

test("a move to a duplicate state is closed, on poll and on webhooks", async () => {
  const deliveries = await pollIssue("2026-12-01T09:00:00.000Z", [
    entry("entry-1", "2026-12-13T10:00:00.000Z", { fromState: { name: "In Progress", type: "started" }, toState: { name: "Duplicate", type: "duplicate" } }),
  ]);
  assert.deepEqual(deliveries.map((delivery) => delivery.kind), ["closed"]);

  const payload = loadCase("08-receive-closed.json").body;
  payload.data.state = { id: "dup", name: "Duplicate", type: "duplicate", color: "#94a3b8" };
  payload.data.stateId = "dup";
  payload.data.completedAt = null;
  payload.data.canceledAt = "2026-12-12T10:08:00.000Z";
  payload.updatedFrom = { updatedAt: "2026-12-12T10:07:00.000Z", stateId: "57a7e000-0000-4000-8000-000000000002", canceledAt: null };
  const body = Buffer.from(JSON.stringify(payload));
  const answer = await connector.receive!({ settings: {}, headers: { "linear-signature": sign(body, "lin_wh_test") }, query: {}, body, secrets: { LINEAR_WEBHOOK_SECRET: "lin_wh_test" } });
  assert.ok(answer.accept);
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.kind), ["closed"]);
});

test("a label change known only by its id gives a delivery with the id as the label", async () => {
  const deliveries = await pollIssue("2026-12-01T09:00:00.000Z", [
    entry("entry-1", "2026-12-13T10:00:00.000Z", { addedLabels: null, addedLabelIds: ["label-gone"], removedLabels: [], removedLabelIds: ["label-hidden"] }),
    entry("entry-2", "2026-12-13T10:01:00.000Z", { addedLabels: [{ id: "label-sous", name: "sous" }], addedLabelIds: ["label-sous"] }),
  ]);
  assert.deepEqual(deliveries.map((delivery) => [delivery.id, delivery.fields?.label]), [
    ["entry-1:labeled:label-gone", "label-gone"],
    ["entry-1:unlabeled:label-hidden", "label-hidden"],
    ["entry-2:labeled:label-sous", "sous"],
  ]);
});

test("the history entry Linear makes with a new issue gives nothing next to `opened`", async () => {
  const deliveries = await pollIssue("2026-12-13T10:00:00.000Z", [
    entry("entry-0", "2026-12-13T10:00:00.000Z", { toState: { name: "Todo", type: "unstarted" } }),
    entry("entry-1", "2026-12-13T10:05:00.000Z", { fromState: { name: "Todo", type: "unstarted" }, toState: { name: "In Progress", type: "started" } }),
  ]);
  assert.deepEqual(deliveries.map((delivery) => delivery.id), ["issue-0001:opened", "entry-1:updated"]);
});

test("a key that cannot be a header value is an error that says so, without the key", async () => {
  const replay = await startReplay([]);
  const secrets = { LINEAR_API_KEY: "lin_api_secret\nX-Other: 1" };
  try {
    for (const call of [
      () => connector.poll!({ settings: { team: "ENG", api: replay.api }, cursor: CURSOR, secrets }),
      () => connector.report!({ ...loadCase("12-report.json").request, settings: { api: replay.api }, secrets }),
    ]) {
      await assert.rejects(async () => call(), (error: Error) => {
        assert.match(error.message, /LINEAR_API_KEY is not a valid header value/);
        assert.doesNotMatch(error.message, /lin_api_secret/);
        return true;
      });
    }
    assert.equal(replay.requests.length, 0);
  } finally {
    await replay.close();
  }
});

test("one change that adds two labels gives two deliveries with distinct ids, on poll and on webhooks alike", async () => {
  const polled = await pollIssue("2026-12-01T09:00:00.000Z", [
    entry("entry-1", "2026-12-13T10:00:00.000Z", { addedLabels: null, addedLabelIds: ["label-a", "label-b"] }),
  ]);
  const payload = loadCase("05-receive-labeled.json").body;
  payload.data.labelIds = ["label-a", "label-b"];
  payload.data.labels = [{ id: "label-a", name: "a" }, { id: "label-b", name: "b" }];
  payload.updatedFrom = { updatedAt: "2026-12-12T10:00:00.000Z", labelIds: [] };
  const body = Buffer.from(JSON.stringify(payload));
  const answer = await connector.receive!({ settings: {}, headers: { "linear-signature": sign(body, "lin_wh_test") }, query: {}, body, secrets: { LINEAR_WEBHOOK_SECRET: "lin_wh_test" } });
  assert.ok(answer.accept);
  for (const deliveries of [polled, answer.deliveries]) {
    const ids = deliveries.map((delivery) => delivery.id);
    assert.deepEqual(deliveries.map((delivery) => delivery.kind), ["labeled", "labeled"]);
    assert.equal(new Set(ids).size, 2, `the ids are not distinct: ${ids.join(", ")}`);
    // Both paths put the label's id right after the kind.
    assert.deepEqual(ids.map((id) => /:labeled:([^:]+)/.exec(id)?.[1]), ["label-a", "label-b"]);
  }
});
