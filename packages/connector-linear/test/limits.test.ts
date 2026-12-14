// The edges of a poll's caps: comments that share a time across the cap, an issue with more new
// history than one poll reads, and pages Linear answers shorter than asked.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PollAnswer } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { label, makeComment, makeIssue, startStandIn, type StandIn } from "./helpers/standin.js";

const SECRETS = { LINEAR_API_KEY: "lin_api_test" };
const CURSOR = "2026-12-13T10:00:00.000Z";
const at = (seconds: number) => new Date(Date.parse(CURSOR) + seconds * 1000).toISOString();

async function poll(standIn: StandIn, cursor: string): Promise<PollAnswer> {
  return connector.poll!({ settings: { team: "ENG", api: standIn.api }, cursor, secrets: SECRETS });
}

/** The ids of `times` polls in a row from CURSOR, each from the last one's cursor. */
async function idsOf(standIn: StandIn, times: number): Promise<string[]> {
  const ids: string[] = [];
  let cursor = CURSOR;
  for (let n = 0; n < times; n++) {
    const answer = await poll(standIn, cursor);
    ids.push(...answer.deliveries.map((delivery) => delivery.id));
    cursor = answer.cursor;
  }
  return ids;
}

test("two comments made in the same millisecond, one each side of the cap, both come", async () => {
  const issue = makeIssue(1, "2026-12-01T09:00:00.000Z");
  // 250 comments fill five pages of 50. The 250th and the 251st share their time.
  const comments = Array.from({ length: 251 }, (_, n) => makeComment(`comment-${String(n + 1).padStart(3, "0")}`, issue, at(Math.min(n + 1, 250))));
  const standIn = await startStandIn([issue], comments);
  try {
    const ids = await idsOf(standIn, 3);
    assert.deepEqual([...new Set(ids)].sort(), comments.map((comment) => `${comment.id}:commented`).sort());
  } finally {
    await standIn.close();
  }
});

test("an issue with more new history than a poll reads says so, and the poll gives the newest it read", async (t) => {
  const issue = makeIssue(1, "2026-12-01T09:00:00.000Z");
  for (let n = 1; n <= 300; n++) label(issue, `entry-${String(n).padStart(3, "0")}`, at(n));
  const said: string[] = [];
  t.mock.method(console, "error", (...parts: unknown[]) => said.push(parts.join(" ")));
  const standIn = await startStandIn([issue], []);
  try {
    const answer = await poll(standIn, CURSOR);
    const ids = answer.deliveries.map((delivery) => delivery.id);
    // 20 entries come with the issue, then at most 5 pages of 50.
    assert.equal(ids.length, 270);
    assert.equal(ids[0], "entry-031:labeled:label-sous");
    assert.equal(ids.at(-1), "entry-300:labeled:label-sous");
    assert.equal(said.length, 1, `the poll said: ${said.join(" | ")}`);
    assert.match(said[0]!, /ENG-1/);
    assert.match(said[0]!, /270/);
  } finally {
    await standIn.close();
  }
});

test("a page shorter than asked, with more records before it, does not end the list", async () => {
  const issues = Array.from({ length: 8 }, (_, n) => {
    const issue = makeIssue(n + 1, "2026-12-01T09:00:00.000Z");
    label(issue, `entry-${n + 1}`, at(n + 1));
    return issue;
  });
  const issue = makeIssue(20, "2026-12-01T09:00:00.000Z");
  const comments = Array.from({ length: 7 }, (_, n) => makeComment(`comment-${n + 1}`, issue, at(n + 1)));
  const standIn = await startStandIn([...issues, issue], comments);
  standIn.pageLimit = 3;
  try {
    const answer = await poll(standIn, CURSOR);
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.id).sort(), [...issues.map((_, n) => `entry-${n + 1}:labeled:label-sous`), ...comments.map((comment) => `${comment.id}:commented`)].sort());
  } finally {
    await standIn.close();
  }
});

test("a full page with no more records before it ends the list, with no request for an empty page", async () => {
  const issues = Array.from({ length: 10 }, (_, n) => {
    const issue = makeIssue(n + 1, "2026-12-01T09:00:00.000Z");
    label(issue, `entry-${n + 1}`, at(n + 1));
    return issue;
  });
  const comments = Array.from({ length: 50 }, (_, n) => makeComment(`comment-${n + 1}`, issues[0]!, at(n + 1)));
  const standIn = await startStandIn(issues, comments);
  try {
    const answer = await poll(standIn, CURSOR);
    assert.equal(answer.deliveries.length, 60);
    assert.deepEqual(standIn.asked.map((asked) => asked.operation), ["SousLatest", "SousIssues", "SousComments"]);
  } finally {
    await standIn.close();
  }
});
