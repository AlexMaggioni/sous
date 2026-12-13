// The poll verb: the baseline, the mapping of each kind and field, bots, paging that stops at the
// cursor, and the requests it sends. Each test answers from a recording or from events it builds.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type Delivery } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { readCase, runPoll } from "./helpers/cases.js";
import { replay, type Exchange } from "./helpers/replay.js";

const token = { GITHUB_TOKEN: "test-token" };
const page = (n: number) => `/repos/acme/app/issues/events?per_page=100${n > 1 ? `&page=${n}` : ""}`;

/** An issue event of the shape the issue events API gives, on issue 3 of acme/app. */
function event(id: number, kind = "labeled") {
  return {
    id,
    node_id: `IE_${id}`,
    event: kind,
    actor: { login: "octocat", id: 583231, type: "User" },
    created_at: "2026-12-13T10:00:00Z",
    label: { name: "sous", color: "0e8a16" },
    issue: {
      number: 3,
      title: "Add a dark mode",
      body: null,
      html_url: "https://github.com/acme/app/issues/3",
      repository_url: "https://api.github.com/repos/acme/app",
      state: "open",
      labels: [{ name: "sous" }],
    },
  };
}

/** Events with the ids from `high` down to `low`, newest first. */
const newestFirst = (high: number, low: number) => Array.from({ length: high - low + 1 }, (_, at) => event(high - at));

/** Polls acme/app against exchanges, and gives the answer and the requests. */
async function poll(cursor: string | null, exchanges: Exchange[], settings: Record<string, unknown> = { repo: "acme/app" }) {
  const server = await replay(exchanges);
  try {
    const answer = await connector.poll({ settings: { ...settings, api: server.api }, cursor, secrets: token });
    assert.deepEqual(checkAnswer("poll", answer), []);
    return { answer, seen: server.seen };
  } finally {
    await server.close();
  }
}

const byId = (deliveries: Delivery[], id: string) => {
  const found = deliveries.find((one) => one.id === id);
  assert.ok(found, `no delivery ${id}`);
  return found;
};

test("a poll with no cursor is the baseline: no deliveries, and the cursor of the newest event", async () => {
  const one = readCase("01-poll-baseline.json");
  const { answer, seen } = await runPoll(one);
  assert.deepEqual(answer, { deliveries: [], cursor: "15500000102" });
  assert.deepEqual(seen.map(({ method, path }) => `${method} ${path}`), [`GET ${page(1)}`]);
});

test("the baseline of a repository with no events gives the cursor 0", async () => {
  const { answer } = await poll(null, [{ request: { method: "GET", path: page(1) }, response: { status: 200, body: [] } }]);
  assert.deepEqual(answer, { deliveries: [], cursor: "0" });
});

test("a poll from a cursor gives the events after it, oldest first, and the newest id as the cursor", async () => {
  const { answer } = await runPoll(readCase("02-poll-kinds.json"));
  const ids = answer.deliveries.map((one) => one.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => Number(BigInt(a) - BigInt(b))));
  assert.deepEqual(ids, Array.from({ length: 9 }, (_, at) => String(15500000103 + at)));
  assert.equal(answer.cursor, "15500000111");
});

test("a labeled event maps to a delivery with each field of 6.5", async () => {
  const one = readCase("02-poll-kinds.json");
  const { answer } = await runPoll(one);
  const raw = (one.exchanges!.find(({ request }) => request.path === page(1))!.response.body as { id: number }[]).find((event) => event.id === 15500000103);
  assert.deepEqual(byId(answer.deliveries, "15500000103"), {
    id: "15500000103",
    source: "github",
    kind: "labeled",
    item: "github:acme/app#3",
    actor: { name: "octocat", bot: false },
    title: "Add a dark mode",
    body: "The page is too bright at night.",
    link: "https://github.com/acme/app/issues/3",
    at: "2026-12-13T10:04:00Z",
    labels: ["sous"],
    fields: { label: "sous", state: "open" },
    raw,
  });
});

test("each kind of the service maps to the kind and fields of 6.5", async () => {
  const { answer } = await runPoll(readCase("02-poll-kinds.json"));
  const shape = (id: string) => {
    const { kind, item, fields } = byId(answer.deliveries, id);
    return { kind, item, fields };
  };
  assert.deepEqual(shape("15500000104"), { kind: "unlabeled", item: "github:acme/app#3", fields: { label: "bug", state: "open" } });
  assert.deepEqual(shape("15500000105"), { kind: "assigned", item: "github:acme/app#3", fields: { assignee: "mona", state: "open" } });
  assert.deepEqual(shape("15500000106"), { kind: "closed", item: "github:acme/app#7", fields: { state: "open" } });
  assert.deepEqual(shape("15500000107"), { kind: "reopened", item: "github:acme/app#7", fields: { state: "open" } });
  assert.deepEqual(shape("15500000108"), { kind: "unassigned", item: "github:acme/app#7", fields: { assignee: "mona", state: "open" } });
  assert.deepEqual(shape("15500000110"), { kind: "updated", item: "github:acme/app#3", fields: { state: "open" } });
  assert.deepEqual(shape("15500000111"), { kind: "milestoned", item: "github:acme/app#3", fields: { state: "open" } });
});

test("an issue with no body gives a delivery with no body", async () => {
  const { answer } = await runPoll(readCase("02-poll-kinds.json"));
  assert.equal("body" in byId(answer.deliveries, "15500000107"), false);
});

test("an event from an account GitHub flags as a bot has bot true, and one from the token's own user has not", async () => {
  const { answer } = await runPoll(readCase("02-poll-kinds.json"));
  assert.deepEqual(byId(answer.deliveries, "15500000109").actor, { name: "renovate[bot]", bot: true });
  assert.deepEqual(byId(answer.deliveries, "15500000106").actor, { name: "sous-reporter", bot: false });
  assert.deepEqual(byId(answer.deliveries, "15500000107").actor, { name: "mona", bot: false });
});

test("an app's token polls, and the events of the app's bot user are marked by their type", async () => {
  const bot = { ...event(12), actor: { login: "sous-app[bot]", id: 9, type: "Bot" } };
  const { answer } = await poll("10", [{ request: { method: "GET", path: page(1) }, response: { status: 200, body: [bot, event(11), event(10)] } }]);
  assert.deepEqual(answer.deliveries.map((one) => [one.id, one.actor?.bot]), [["11", false], ["12", true]]);
});

test("a repeated poll from the same cursor gives the same ids", async () => {
  const one = readCase("02-poll-kinds.json");
  const first = await runPoll(one);
  const second = await runPoll(one);
  assert.deepEqual(second.answer.deliveries.map((d) => d.id), first.answer.deliveries.map((d) => d.id));
  assert.equal(second.answer.cursor, first.answer.cursor);
});

test("a restart from the cursor gives the later events once, and none of the earlier ones", async () => {
  const { answer } = await runPoll(readCase("03-poll-restart.json"));
  assert.deepEqual(answer.deliveries.map((one) => one.id), ["15500000112", "15500000113"]);
  assert.equal(answer.cursor, "15500000113");
});

test("paging reads the next page until it reaches the cursor, and reads no page after", async () => {
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: page(1) }, response: { status: 200, body: newestFirst(250, 151) } },
    { request: { method: "GET", path: page(2) }, response: { status: 200, body: newestFirst(150, 51) } },
    { request: { method: "GET", path: page(3) }, response: { status: 200, body: newestFirst(50, 1) } },
  ];
  const { answer, seen } = await poll("120", exchanges);
  assert.deepEqual(answer.deliveries.map((one) => Number(one.id)), Array.from({ length: 130 }, (_, at) => 121 + at));
  assert.equal(answer.cursor, "250");
  assert.deepEqual(seen.map(({ path }) => path), [page(1), page(2)]);
});

test("an event that moves to the next page while the poll reads is given once", async () => {
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: page(1) }, response: { status: 200, body: newestFirst(250, 151) } },
    // A new event came between the two reads, so event 151 shows again at the top of page 2.
    { request: { method: "GET", path: page(2) }, response: { status: 200, body: newestFirst(151, 52) } },
  ];
  const { answer } = await poll("100", exchanges);
  assert.deepEqual(answer.deliveries.map((one) => Number(one.id)), Array.from({ length: 150 }, (_, at) => 101 + at));
});

test("a page with fewer than 100 events is the last one", async () => {
  const exchanges: Exchange[] = [{ request: { method: "GET", path: page(1) }, response: { status: 200, body: newestFirst(60, 1) } }];
  const { answer, seen } = await poll("0", exchanges);
  assert.equal(answer.deliveries.length, 60);
  assert.deepEqual(seen.map(({ path }) => path), [page(1)]);
});

test("one poll reads at most 10 pages, and its cursor is the newest event it read", async () => {
  const pages: Exchange[] = Array.from({ length: 11 }, (_, at) => ({
    request: { method: "GET", path: page(at + 1) },
    response: { status: 200, body: newestFirst(2000 - at * 100, 1901 - at * 100) },
  }));
  const { answer, seen } = await poll("5", pages);
  assert.equal(seen.filter(({ path }) => path.startsWith("/repos/")).length, 10);
  assert.equal(answer.deliveries.length, 1000);
  assert.equal(answer.deliveries[0].id, "1001");
  assert.equal(answer.cursor, "2000");
});

test("a poll with no new event keeps its cursor", async () => {
  const { answer } = await poll("12", [{ request: { method: "GET", path: page(1) }, response: { status: 200, body: newestFirst(12, 1) } }]);
  assert.deepEqual(answer, { deliveries: [], cursor: "12" });
});

test("each request sends the token as a bearer, and asks for GitHub's JSON", async () => {
  const { seen } = await runPoll(readCase("02-poll-kinds.json"));
  for (const one of seen) {
    assert.equal(one.headers.authorization, "Bearer test-token");
    assert.equal(one.headers.accept, "application/vnd.github+json");
    assert.ok(String(one.headers["user-agent"] ?? "").length > 0);
  }
});

test("a failed request is an error that says what GitHub answered", async () => {
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: page(1) }, response: { status: 404, body: { message: "Not Found" } } },
  ];
  const server = await replay(exchanges);
  try {
    await assert.rejects(
      connector.poll({ settings: { repo: "acme/app", api: server.api }, cursor: "1", secrets: token }),
      (error: Error) => /404/.test(error.message) && /Not Found/.test(error.message),
    );
  } finally {
    await server.close();
  }
});

test("a cursor that is not an event id is an error", async () => {
  await assert.rejects(connector.poll({ settings: { repo: "acme/app", api: "http://127.0.0.1:1" }, cursor: "yesterday", secrets: token }), /cursor/);
});

test("a page that is not newest first does not end the reading at the cursor, so no newer event on a later page is lost", async () => {
  // GitHub's page names no order. Page 1 here holds an event before the cursor among newer ones.
  const mixed = [...newestFirst(250, 200), event(90), ...newestFirst(199, 152)];
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: page(1) }, response: { status: 200, body: mixed } },
    { request: { method: "GET", path: page(2) }, response: { status: 200, body: newestFirst(151, 101) } },
  ];
  const { answer, seen } = await poll("100", exchanges);
  assert.equal(mixed.length, 100);
  assert.deepEqual(answer.deliveries.map((one) => Number(one.id)), Array.from({ length: 150 }, (_, at) => 101 + at));
  assert.equal(answer.cursor, "250");
  assert.deepEqual(seen.map(({ path }) => path), [page(1), page(2)]);
});
