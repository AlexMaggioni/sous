// The ClickUp connector's poll, over a stand-in of the API that answers from the recordings.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAnswer } from "@sous-run/connector";
import { MAX_PAGES, PAGE_SIZE, clickup } from "../src/index.js";
import { iso, recording, replay, type Exchange, type Replay } from "./helpers/replay.js";

const secrets = { CLICKUP_TOKEN: "pk_test_token" };
const TEAM = "9012345678";
const servers: Replay[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

/** Runs the connector's poll against a server that answers with the exchanges. */
async function poll(exchanges: Exchange[], cursor: string | null, settings: Record<string, unknown> = { team: TEAM }) {
  const server = await replay(exchanges);
  servers.push(server);
  const answer = await clickup.poll!({ settings: { ...settings, api: server.api }, cursor, secrets });
  return { answer, server };
}

/** A task of ClickUp's task list, with the fields the connector reads. */
function task(id: string, updated: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    custom_id: null,
    name: `Task ${id}`,
    text_content: "",
    status: { status: "to do", color: "#d3d3d3", type: "open", orderindex: 0 },
    date_created: "1765000000000",
    date_updated: String(updated),
    date_closed: null,
    date_done: null,
    creator: { id: 81234567, username: "Dana Reyes", email: "dana@example.com" },
    tags: [],
    url: `https://app.clickup.com/t/${id}`,
    ...extra,
  };
}

/** A task made at its update, so poll gives it as opened and reads no comment for it. */
const made = (id: string, updated: number) => task(id, updated, { date_created: String(updated) });

/** The path of one page of the tasks updated after a cursor. */
const pagePath = (cursor: string, page: number, team = TEAM) =>
  `/v2/team/${team}/task?order_by=updated&reverse=true&subtasks=true&include_closed=true&date_updated_gt=${cursor}&page=${page}`;

test("a poll with no cursor is the baseline: no deliveries, and the time of the latest update", async () => {
  const baseline = recording("01-poll-baseline.json");
  const { answer, server } = await poll(baseline.exchanges!, null, baseline.settings);
  assert.deepEqual(answer, { deliveries: [], cursor: "1765620000000" });
  assert.deepEqual(server.seen.map((seen) => seen.path), [baseline.exchanges![0]!.request.path]);
  assert.equal(server.seen[0]!.headers.authorization, "pk_test_token");
});

test("a baseline over a workspace with no task gives the cursor 0", async () => {
  const path = `/v2/team/${TEAM}/task?order_by=updated&subtasks=true&include_closed=true&page=0`;
  const { answer } = await poll([{ request: { method: "GET", path }, response: { status: 200, body: { tasks: [] } } }], null);
  assert.deepEqual(answer, { deliveries: [], cursor: "0" });
});

test("a baseline whose first page is full reads the other order too, and keeps the latest update of both", async () => {
  const base = `/v2/team/${TEAM}/task?order_by=updated&subtasks=true&include_closed=true&page=0`;
  const reversed = `/v2/team/${TEAM}/task?order_by=updated&reverse=true&subtasks=true&include_closed=true&page=0`;
  const oldest = Array.from({ length: PAGE_SIZE }, (_, index) => task(`o${index}`, 1765000000000 + index));
  const newest = [task("n0", 1765620000000), task("n1", 1765610000000)];
  for (const [first, second] of [[oldest, newest], [newest.concat(oldest.slice(2)), oldest]] as const) {
    const { answer, server } = await poll(
      [
        { request: { method: "GET", path: base }, response: { status: 200, body: { tasks: first } } },
        { request: { method: "GET", path: reversed }, response: { status: 200, body: { tasks: second } } },
      ],
      null,
    );
    assert.deepEqual(answer, { deliveries: [], cursor: "1765620000000" });
    assert.deepEqual(server.seen.map((seen) => seen.path), [base, reversed]);
  }
});

test("a poll from a cursor maps each task to updated, opened or closed, with its fields, oldest first", async () => {
  const kinds = recording("02-poll-kinds.json");
  const { answer, server } = await poll(kinds.exchanges!, "1765620000000", kinds.settings);
  const tasks = (kinds.exchanges![0]!.response.body as { tasks: Record<string, unknown>[] }).tasks;
  assert.deepEqual(answer.deliveries, [
    {
      id: "86c1aaa01@1765620060000",
      source: "clickup",
      kind: "updated",
      item: "clickup:86c1aaa01",
      title: "Fix the login page",
      body: "The login page loops after a wrong password.",
      link: "https://app.clickup.com/t/86c1aaa01",
      at: iso("1765620060000"),
      labels: ["sous"],
      fields: { state: "in progress" },
      raw: tasks[0],
    },
    {
      id: "86c1aaa02@1765620090000",
      source: "clickup",
      kind: "opened",
      item: "clickup:86c1aaa02",
      actor: { name: "Dana Reyes", bot: false },
      title: "Add a dark theme",
      body: "The settings page needs a dark theme.",
      link: "https://app.clickup.com/t/86c1aaa02",
      at: iso("1765620090000"),
      labels: [],
      fields: { state: "to do" },
      raw: tasks[1],
    },
    {
      id: "86c1aaa03@1765620120000",
      source: "clickup",
      kind: "closed",
      item: "clickup:86c1aaa03",
      title: "Old bug",
      link: "https://app.clickup.com/t/86c1aaa03",
      at: iso("1765620120000"),
      labels: [],
      fields: { state: "complete" },
      raw: tasks[2],
    },
    {
      id: "86c1aaa04@1765620180000",
      source: "clickup",
      kind: "opened",
      item: "clickup:86c1aaa04",
      actor: { name: "Sous Agent", bot: true },
      title: "Follow-up from the run",
      link: "https://app.clickup.com/t/86c1aaa04",
      at: iso("1765620180000"),
      labels: [],
      fields: { state: "to do" },
      raw: tasks[3],
    },
  ]);
  assert.equal(answer.cursor, "1765620180000");
  assert.deepEqual(checkAnswer("poll", answer), []);
  assert.deepEqual(server.unmatched, []);
  for (const seen of server.seen) assert.equal(seen.headers.authorization, "pk_test_token");
});

test("the recorded cases give the deliveries their expect names, and a repeated poll the same ids", async () => {
  for (const [file, cursor] of [["02-poll-kinds.json", "1765620000000"], ["03-poll-restart.json", "1765620180000"]] as const) {
    const recorded = recording(file);
    for (let round = 0; round < 2; round++) {
      const { answer } = await poll(recorded.exchanges!, cursor, recorded.settings);
      const got = answer.deliveries.map(({ id, kind, item }) => ({ id, kind, item }));
      assert.deepEqual(got, recorded.expect!.deliveries, `${file}, round ${round + 1}`);
      assert.equal(answer.cursor, recorded.expect!.cursor);
    }
  }
});

test("a poll after a restart gives the later update once, and none of the events before its cursor", async () => {
  const kinds = recording("02-poll-kinds.json");
  const first = await poll(kinds.exchanges!, "1765620000000", kinds.settings);
  const restart = recording("03-poll-restart.json");
  const { answer } = await poll(restart.exchanges!, first.answer.cursor, restart.settings);
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.id), ["86c1aaa01@1765620240000"]);
  const before = new Set(first.answer.deliveries.map((delivery) => delivery.id));
  assert.ok(answer.deliveries.every((delivery) => !before.has(delivery.id)));
  assert.equal(answer.deliveries[0]!.fields?.state, "review");
});

test("a task closed with a done status is closed too, and a task that stays closed is updated", async () => {
  const done = task("t1", 1765620060000, {
    status: { status: "shipped", color: "#6bc950", type: "done", orderindex: 3 },
    date_done: "1765620060000",
  });
  const stillClosed = task("t2", 1765620070000, {
    status: { status: "complete", color: "#6bc950", type: "closed", orderindex: 4 },
    date_closed: "1765500000000",
  });
  const tasks = [done, stillClosed];
  const { answer } = await poll(
    [
      { request: { method: "GET", path: pagePath("1765620000000", 0) }, response: { status: 200, body: { tasks } } },
      { request: { method: "GET", path: "/v2/task/t2/comment" }, response: { status: 200, body: { comments: [] } } },
    ],
    "1765620000000",
  );
  assert.deepEqual(answer.deliveries.map(({ kind, at }) => ({ kind, at })), [
    { kind: "closed", at: iso("1765620060000") },
    { kind: "updated", at: iso("1765620070000") },
  ]);
});

test("a task ClickBot made is from a bot", async () => {
  const made = task("t1", 1765620060000, { date_created: "1765620060000", creator: { id: -1, username: "ClickBot", email: "" } });
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: pagePath("1765620000000", 0) }, response: { status: 200, body: { tasks: [made] } } },
  ];
  const { answer, server } = await poll(exchanges, "1765620000000");
  assert.deepEqual(answer.deliveries[0]!.actor, { name: "ClickBot", bot: true });
  assert.deepEqual(server.unmatched, []);
});

test("a poll reads the next page while a page is full, and answers the oldest first", async () => {
  const cursor = "1765620000000";
  const full = Array.from({ length: PAGE_SIZE }, (_, index) => made(`a${index}`, 1765620000000 + 1000 * (index + 2)));
  const last = [made("late", 1765620000000 + 1000 * (PAGE_SIZE + 5)), made("early", 1765620000001)];
  const { answer, server } = await poll(
    [
      { request: { method: "GET", path: pagePath(cursor, 0) }, response: { status: 200, body: { tasks: full } } },
      { request: { method: "GET", path: pagePath(cursor, 1) }, response: { status: 200, body: { tasks: last } } },
    ],
    cursor,
  );
  assert.deepEqual(server.seen.map((seen) => seen.path), [pagePath(cursor, 0), pagePath(cursor, 1)]);
  assert.equal(answer.deliveries.length, PAGE_SIZE + 2);
  assert.equal(answer.deliveries[0]!.item, "clickup:early");
  assert.equal(answer.deliveries.at(-1)!.item, "clickup:late");
  const times = answer.deliveries.map((delivery) => Date.parse(delivery.at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.equal(answer.cursor, String(1765620000000 + 1000 * (PAGE_SIZE + 5)));
});

test(`a poll reads at most ${MAX_PAGES} pages, and its cursor is the latest update below the newest it read`, async () => {
  assert.ok(MAX_PAGES >= 2);
  const cursor = "1765620000000";
  let at = 1765620000000;
  const exchanges: Exchange[] = [];
  for (let page = 0; page <= MAX_PAGES; page++) {
    const tasks = Array.from({ length: PAGE_SIZE }, (_, index) => made(`p${page}-${index}`, (at += 1000)));
    exchanges.push({ request: { method: "GET", path: pagePath(cursor, page) }, response: { status: 200, body: { tasks } } });
  }
  const { answer, server } = await poll(exchanges, cursor);
  assert.equal(server.seen.length, MAX_PAGES);
  assert.equal(answer.deliveries.length, MAX_PAGES * PAGE_SIZE);
  const below = (exchanges[MAX_PAGES - 1]!.response.body as { tasks: { date_updated: string }[] }).tasks.at(-2)!.date_updated;
  assert.equal(answer.cursor, below);
});

test("a poll stops at the cursor: a task updated at or before it gives no delivery", async () => {
  const cursor = "1765620000000";
  const tasks = [task("same", 1765620000000), task("older", 1765610000000), task("newer", 1765620000001)];
  const { answer, server } = await poll(
    [
      { request: { method: "GET", path: pagePath(cursor, 0) }, response: { status: 200, body: { tasks } } },
      { request: { method: "GET", path: "/v2/task/newer/comment" }, response: { status: 200, body: { comments: [] } } },
    ],
    cursor,
  );
  assert.deepEqual(server.unmatched, []);
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.item), ["clickup:newer"]);
  assert.equal(answer.cursor, "1765620000001");
});

test("a poll with no new task keeps its cursor", async () => {
  const cursor = "1765620000000";
  const { answer } = await poll([{ request: { method: "GET", path: pagePath(cursor, 0) }, response: { status: 200, body: { tasks: [] } } }], cursor);
  assert.deepEqual(answer, { deliveries: [], cursor });
});

test("the list and space settings narrow the task list", async () => {
  const cursor = "1765620000000";
  const path = `${pagePath(cursor, 0)}&list_ids%5B%5D=901200001&list_ids%5B%5D=901200002&space_ids%5B%5D=90120000`;
  const { server } = await poll(
    [{ request: { method: "GET", path }, response: { status: 200, body: { tasks: [] } } }],
    cursor,
    { team: TEAM, list: ["901200001", "901200002"], space: 90120000 },
  );
  assert.deepEqual(server.seen.map((seen) => seen.path), [path]);
  assert.deepEqual(server.unmatched, []);
});

test("a poll with no team, or a team that is not an id, is refused with a sentence", async () => {
  for (const settings of [{}, { team: "" }, { team: "my workspace" }, { team: ["9012345678"] }]) {
    await assert.rejects(poll([], "1765620000000", settings), /settings\.team.*ClickUp workspace/);
  }
});

test("a list or space setting that is not an id is refused with a sentence", async () => {
  await assert.rejects(poll([], "1765620000000", { team: TEAM, list: "Backlog" }), /settings\.list/);
  await assert.rejects(poll([], "1765620000000", { team: TEAM, space: [true] }), /settings\.space/);
});

test("a cursor that is not a time in milliseconds is refused with a sentence", async () => {
  await assert.rejects(poll([], "yesterday"), /cursor "yesterday"/);
});

test("an answer of the API other than 200 fails the poll with a sentence that names it", async () => {
  const path = pagePath("1765620000000", 0);
  await assert.rejects(
    poll([{ request: { method: "GET", path }, response: { status: 401, body: { err: "Token invalid", ECODE: "OAUTH_025" } } }], "1765620000000"),
    /ClickUp answered 401 to the task list: Token invalid/,
  );
});

test("without settings.api the poll calls ClickUp's own address", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ tasks: [] }), { status: 200, headers: { "content-type": "application/json" } });
  });
  await clickup.poll!({ settings: { team: TEAM }, cursor: null, secrets });
  assert.deepEqual(urls, [`https://api.clickup.com/api/v2/team/${TEAM}/task?order_by=updated&subtasks=true&include_closed=true&page=0`]);
});
