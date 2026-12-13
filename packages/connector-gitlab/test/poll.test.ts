// poll against a local stand-in for GitLab: the baseline, a poll from a cursor that gives each
// kind, the restart, the paging that stops at the cursor, and the settings it refuses.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector, PAGES } from "../src/index.js";
import { brief, poll } from "./helpers/call.js";
import { recording, type Exchange } from "./helpers/replay.js";

const settings = { project: "acme/app" };
const events = "/projects/acme%2Fapp/events";

test("a poll with no cursor is the baseline: no deliveries, and the cursor of the latest event", async () => {
  const baseline = recording("01-baseline.json");
  const { answer, seen } = await poll(baseline.exchanges!, baseline.settings, null);
  assert.deepEqual(answer, { deliveries: [], cursor: baseline.expect!.cursor });
  assert.deepEqual(
    seen.map((request) => request.path),
    baseline.exchanges!.map((exchange) => exchange.request.path),
  );
  assert.equal(seen[0]?.headers["private-token"], "test-token");
});

test("the baseline of an empty project starts each list from the first time", async () => {
  const empty: Exchange[] = recording("01-baseline.json").exchanges!.map((exchange) => ({
    ...exchange,
    response: { status: 200, body: [] },
  }));
  const { answer } = await poll(empty, settings, null);
  assert.deepEqual(answer, {
    deliveries: [],
    cursor: JSON.stringify({
      issue: "1970-01-01T00:00:00.000Z",
      note: "1970-01-01T00:00:00.000Z",
      issues: "1970-01-01T00:00:00.000Z",
      read: [],
      labels: "1970-01-01T00:00:00.000Z",
      seen: [],
    }),
  });
});

test("a poll from the cursor gives each kind once, oldest first, with sous's note and bot users marked", async () => {
  const later = recording("02-poll.json");
  const { answer, seen } = await poll(later.exchanges!, later.settings, later.cursor as string);
  assert.deepEqual(brief(answer.deliveries), later.expect!.deliveries);
  assert.equal(answer.cursor, later.expect!.cursor);
  assert.deepEqual(
    seen.map((request) => `${request.method} ${request.path}`),
    later.exchanges!.map((exchange) => `${exchange.request.method} ${exchange.request.path}`),
  );
  const times = answer.deliveries.map((delivery) => Date.parse(delivery.at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  const by = Object.fromEntries(answer.deliveries.map((delivery) => [delivery.id, delivery]));
  assert.deepEqual(by["note-502"]?.actor, { name: "dana", bot: true });
  assert.deepEqual(by["label-63"]?.actor, { name: "project_42_bot_4ffca233d8298ea1", bot: true });
  assert.deepEqual(by["label-61"]?.actor, { name: "dana", bot: false });
  assert.deepEqual(by["event-206"]?.fields, { state: "closed" });
  assert.deepEqual(by["event-207"]?.fields, { state: "opened" });
  assert.deepEqual(by["label-62"]?.fields, { state: "opened", label: "triage" });
  assert.deepEqual(by["note-501"]?.fields, { state: "opened", comment: "Please take this one." });
  assert.equal(by["event-203"]?.body, "The settings page needs a dark theme.");
  assert.deepEqual(by["event-203"]?.labels, ["sous", "bug"]);
});

test("a poll from the cursor the poll before gave delivers only the later events", async () => {
  const first = recording("02-poll.json");
  const restart = recording("03-restart.json");
  assert.deepEqual(restart.cursor, { from: "02-poll.json" });
  const before = await poll(first.exchanges!, first.settings, first.cursor as string);
  const after = await poll(restart.exchanges!, restart.settings, before.answer.cursor);
  assert.deepEqual(brief(after.answer.deliveries), restart.expect!.deliveries);
  assert.equal(after.answer.cursor, restart.expect!.cursor);
  const earlier = new Set(before.answer.deliveries.map((delivery) => delivery.id));
  assert.deepEqual(after.answer.deliveries.filter((delivery) => earlier.has(delivery.id)), []);
});

/** An issue event of issue #3 by dana, at a minute after 2026-12-12T00:00Z that grows with its id. */
const issueEvent = (id: number) => ({
  id,
  action_name: "opened",
  target_iid: 3,
  target_type: "Issue",
  target_title: "Add dark mode",
  created_at: new Date(Date.UTC(2026, 11, 12) + id * 60_000).toISOString(),
  author: { id: 7, name: "Dana Ruiz", username: "dana" },
});
/** The ids from top down to bottom, newest first, as the events API answers. */
const ids = (top: number, bottom: number) => Array.from({ length: top - bottom + 1 }, (_, at) => top - at);
/** A page of events, with GitLab's x-next-page header when a page follows. */
const page = (target: string, number: number, body: unknown[], more = false): Exchange => ({
  request: { method: "GET", path: `${events}?target_type=${target}&per_page=100&page=${number}` },
  response: { status: 200, body, headers: { "x-page": String(number), "x-next-page": more ? String(number + 1) : "" } },
});
const cursorAt = (event: number) =>
  JSON.stringify({ issue: event, note: event, issues: "2026-12-12T00:00:00.000Z", read: [], labels: "2026-12-12T00:00:00.000Z", seen: [] });
const quiet = (issuePages: Exchange[]): Exchange[] => [
  ...issuePages,
  page("note", 1, []),
  {
    request: {
      method: "GET",
      path: "/projects/acme%2Fapp/issues?updated_after=2026-12-12T00%3A00%3A00.000Z&order_by=updated_at&sort=asc&per_page=100&page=1",
    },
    response: { status: 200, body: [] },
  },
  {
    request: { method: "GET", path: "/projects/acme%2Fapp/issues?iids%5B%5D=3&per_page=100" },
    response: {
      status: 200,
      body: [
        {
          id: 1003,
          iid: 3,
          title: "Add dark mode",
          state: "opened",
          labels: [],
          updated_at: "2026-12-11T10:00:00.000Z",
          web_url: "https://gitlab.com/acme/app/-/issues/3",
        },
      ],
    },
  },
];

test("paging reads newest first and stops at the page that reaches the cursor", async () => {
  const exchanges = quiet([page("issue", 1, ids(250, 151).map(issueEvent), true), page("issue", 2, ids(150, 51).map(issueEvent), true)]);
  const { answer, seen } = await poll(exchanges, settings, cursorAt(120));
  assert.deepEqual(
    answer.deliveries.map((delivery) => delivery.id),
    ids(250, 121)
      .reverse()
      .map((id) => `event-${id}`),
  );
  assert.equal(JSON.parse(answer.cursor).issue, 250);
  assert.equal(seen.filter((request) => request.path.includes("target_type=issue")).length, 2);
  assert.equal(answer.deliveries[0]?.link, "https://gitlab.com/acme/app/-/issues/3");
});

test("paging goes past a page shorter than a full one while a page follows, and stops at the last page", async () => {
  const exchanges = quiet([page("issue", 1, ids(140, 131).map(issueEvent), true), page("issue", 2, ids(130, 101).map(issueEvent))]);
  const { answer, seen } = await poll(exchanges, settings, cursorAt(100));
  assert.equal(answer.deliveries.length, 40);
  assert.equal(seen.filter((request) => request.path.includes("target_type=issue")).length, 2);
});

test("paging stops after its page cap, and the cursor moves to the newest event read", async () => {
  const top = 5000;
  const pages = Array.from({ length: PAGES + 1 }, (_, at) =>
    page("issue", at + 1, ids(top - at * 100, top - at * 100 - 99).map(issueEvent), true),
  );
  const { answer, seen } = await poll(quiet(pages), settings, cursorAt(10));
  assert.equal(seen.filter((request) => request.path.includes("target_type=issue")).length, PAGES);
  assert.equal(answer.deliveries.length, PAGES * 100);
  assert.equal(answer.deliveries[0]?.id, `event-${top - PAGES * 100 + 1}`);
  assert.equal(JSON.parse(answer.cursor).issue, top);
});

test("poll refuses a missing project, a bad api address and a cursor it did not write, each with a sentence", async () => {
  const call = async (over: Record<string, unknown>, cursor: string | null = null) =>
    connector.poll!({ settings: over, cursor, secrets: { GITLAB_TOKEN: "test-token" } });
  await assert.rejects(call({}), /setting project is missing/);
  await assert.rejects(call({ project: "" }), /setting project/);
  await assert.rejects(call({ project: "acme/app", api: "ftp://gitlab.example" }), /setting api/);
  await assert.rejects(call({ project: "acme/app", api: "http://127.0.0.1:1" }, "yesterday"), /cursor/);
});

test("poll turns GitLab's error answer into a sentence that names the status and keeps the token out", async () => {
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: `${events}?target_type=issue&per_page=100&page=1` }, response: { status: 401, body: { message: "401 Unauthorized" } } },
  ];
  await assert.rejects(poll(exchanges, settings, cursorAt(1)), (error: Error) => {
    assert.match(error.message, /GitLab answered 401/);
    assert.match(error.message, /401 Unauthorized/);
    assert.doesNotMatch(error.message, /test-token/);
    return true;
  });
});

test("a numeric project id goes in the path as it is and names the item", async () => {
  const exchanges = recording("01-baseline.json").exchanges!.map((exchange) => ({
    ...exchange,
    request: { ...exchange.request, path: exchange.request.path.replace("acme%2Fapp", "42") },
  }));
  const { answer } = await poll(exchanges, { project: 42 }, null);
  assert.equal(JSON.parse(answer.cursor).issue, 200);
});
