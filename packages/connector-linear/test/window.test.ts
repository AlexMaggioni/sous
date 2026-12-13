// A poll reads the issues and then the comments. A change made between those requests must come in
// this poll or the next: both lists stop at one upper time, taken before them, and that time is the
// next cursor.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PollAnswer } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { label, makeComment, makeIssue, startStandIn, type Asked, type StandIn } from "./helpers/standin.js";

const SECRETS = { LINEAR_API_KEY: "lin_api_test" };

async function poll(standIn: StandIn, cursor: string | null): Promise<PollAnswer> {
  return connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor, secrets: SECRETS });
}

test("a label and a comment made while a poll reads its pages are given once, by this poll or the next", async () => {
  const eng1 = makeIssue(1, "2026-12-01T09:00:00.000Z");
  const eng2 = makeIssue(2, "2026-12-01T09:00:00.000Z");
  label(eng1, "entry-eng1", "2026-12-13T10:01:00.000Z");
  let changed = false;
  // After poll 1's issue query, Ada labels ENG-2 at 10:02 and comments on it at 10:03.
  const standIn = await startStandIn([eng1, eng2], [], (asked: Asked, live) => {
    if (changed || asked.operation !== "SousIssues") return;
    changed = true;
    label(eng2, "entry-eng2", "2026-12-13T10:02:00.000Z");
    live.comments.push(makeComment("comment-eng2", eng2, "2026-12-13T10:03:00.000Z"));
  });
  try {
    const first = await poll(standIn, "2026-12-13T10:00:00.000Z");
    assert.ok(changed, "poll 1 never read its issues");
    const second = await poll(standIn, first.cursor);
    const ids = [...first.deliveries, ...second.deliveries].map((delivery) => delivery.id);
    assert.deepEqual([...new Set(ids)].sort(), ["comment-eng2:commented", "entry-eng1:labeled:label-sous", "entry-eng2:labeled:label-sous"]);
    assert.equal(ids.length, 3, `a delivery came twice: ${ids.join(", ")}`);
  } finally {
    await standIn.close();
  }
});

test("the cursor is the upper time read before the lists, not a later time read in them", async () => {
  const eng1 = makeIssue(1, "2026-12-01T09:00:00.000Z");
  label(eng1, "entry-eng1", "2026-12-13T10:01:00.000Z");
  const standIn = await startStandIn([eng1], [], (asked, live) => {
    if (asked.operation === "SousIssues" && live.comments.length === 0) live.comments.push(makeComment("late", eng1, "2026-12-13T10:03:00.000Z"));
  });
  try {
    const answer = await poll(standIn, "2026-12-13T10:00:00.000Z");
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.id), ["entry-eng1:labeled:label-sous"]);
    assert.equal(answer.cursor, "2026-12-13T10:01:00.000Z");
    const next = await poll(standIn, answer.cursor);
    assert.deepEqual(next.deliveries.map((delivery) => delivery.id), ["late:commented"]);
    assert.equal(next.cursor, "2026-12-13T10:03:00.000Z");
  } finally {
    await standIn.close();
  }
});
