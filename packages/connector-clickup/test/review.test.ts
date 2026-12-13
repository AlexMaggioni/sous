// The review's findings: a report's comment found on poll, the cursor when the page cap stops a
// poll, a fetch that fails, a removed tag's shape, and ClickBot by its id.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, test } from "node:test";
import type { Delivery, ReportCall } from "@sous-run/connector";
import { MAX_COMMENT_READS, MAX_PAGES, PAGE_SIZE, clickup } from "../src/index.js";
import { recording, replay, sign, type Exchange, type Replay } from "./helpers/replay.js";

const TEAM = "9012345678";
const CURSOR = 1765620000000;
const SECRET = "test-webhook-secret";
const dana = { id: 81234567, username: "Dana Reyes", email: "dana@example.com" };
const servers: Replay[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

/** The path of one page of the tasks updated after a cursor. */
const pagePath = (cursor: number, page: number) =>
  `/v2/team/${TEAM}/task?order_by=updated&reverse=true&subtasks=true&include_closed=true&date_updated_gt=${cursor}&page=${page}`;

/** The path of a task's comments. */
const commentsPath = (id: string) => `/v2/task/${id}/comment`;

/** A task made before the cursor and updated at `updated`, so poll gives it as updated. */
function task(id: string, updated: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `Task ${id}`,
    text_content: "",
    status: { status: "in progress", color: "#4194f6", type: "custom", orderindex: 1 },
    date_created: "1765000000000",
    date_updated: String(updated),
    date_closed: null,
    date_done: null,
    creator: dana,
    tags: [],
    url: `https://app.clickup.com/t/${id}`,
    ...extra,
  };
}

/** A task made at `at`, after the cursor, so poll gives it as opened and reads no comment for it. */
const newTask = (id: string, at: number) => task(id, at, { date_created: String(at) });

/** A comment of ClickUp's task comments, in the shape GET /v2/task/{id}/comment gives. */
function comment(id: string, text: string, date: number, user: Record<string, unknown> = dana) {
  return { id, comment: [{ text }], comment_text: text, user, resolved: false, assignee: null, assigned_by: null, reactions: [], date: String(date) };
}

const page = (path: string, tasks: unknown[]): Exchange => ({ request: { method: "GET", path }, response: { status: 200, body: { tasks } } });
const comments = (id: string, list: unknown[]): Exchange => ({ request: { method: "GET", path: commentsPath(id) }, response: { status: 200, body: { comments: list } } });

/** Runs the poll against a server that answers with the exchanges. */
async function poll(exchanges: Exchange[], cursor: number, token = "pk_dana") {
  const server = await replay(exchanges);
  servers.push(server);
  const answer = await clickup.poll!({ settings: { team: TEAM, api: server.api }, cursor: String(cursor), secrets: { CLICKUP_TOKEN: token } });
  return { answer, server };
}

const byItem = (deliveries: Delivery[]) => new Map(deliveries.map((delivery) => [delivery.item, delivery]));

/** The deliveries of a signed webhook. */
async function receive(body: unknown): Promise<Delivery[]> {
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  const answer = await clickup.receive!({ settings: {}, headers: { "x-signature": sign(raw, SECRET) }, query: {}, body: raw, secrets: { CLICKUP_WEBHOOK_SECRET: SECRET } });
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: Delivery[] }).deliveries;
}

/** A webhook with one history item of a field, by a user. */
function hook(field: string, change: Record<string, unknown>, user: Record<string, unknown> = dana) {
  return {
    event: "taskUpdated",
    history_items: [{ id: "2800797048554170900", type: 1, date: "1765620300000", field, parent_id: "901200001", data: {}, source: null, user, ...change }],
    task_id: "86c1aaa01",
    webhook_id: "4b67ac88-e506-4a29-9d42-26e504e3435e",
  };
}

test("on poll, an update whose newest comment is sous's report, made at the update, is a bot's", async () => {
  const updated = CURSOR + 60_000;
  const { answer, server } = await poll(
    [
      page(pagePath(CURSOR, 0), [newTask("86c1aaa0b", CURSOR + 30_000), task("86c1aaa0a", updated)]),
      comments("86c1aaa0a", [
        comment("648893201", "sous finished the run.\nhttps://github.com/acme/app/pull/7\nReported by sous.", updated - 300),
        comment("648893200", "Please also check the reset link.", CURSOR + 10_000),
      ]),
    ],
    CURSOR,
  );
  assert.deepEqual(server.seen.map((seen) => seen.path), [pagePath(CURSOR, 0), commentsPath("86c1aaa0a")]);
  assert.equal(server.seen[1]!.headers.authorization, "pk_dana");
  const delivered = byItem(answer.deliveries);
  assert.deepEqual(delivered.get("clickup:86c1aaa0a")!.actor, { name: "Dana Reyes", bot: true });
  assert.equal(delivered.get("clickup:86c1aaa0a")!.kind, "updated");
  assert.deepEqual(delivered.get("clickup:86c1aaa0b")!.actor, { name: "Dana Reyes", bot: false });
});

test("on poll, an update stays a person's when its newest comment is no report, or the report came apart from the update", async () => {
  const updated = CURSOR + 60_000;
  const { answer, server } = await poll(
    [
      page(pagePath(CURSOR, 0), [task("86c1aaa0c", updated), task("86c1aaa0d", updated + 1000), task("86c1aaa0e", updated + 2000)]),
      comments("86c1aaa0c", [
        comment("648893211", "Looks good.", updated),
        comment("648893210", "sous started the run.\nReported by sous.", updated - 1000),
      ]),
      comments("86c1aaa0d", [comment("648893212", "sous started the run.\nReported by sous.", updated + 1000 - 5000)]),
      comments("86c1aaa0e", []),
    ],
    CURSOR,
  );
  assert.deepEqual(server.seen.map((seen) => seen.path).slice(1).sort(), ["86c1aaa0c", "86c1aaa0d", "86c1aaa0e"].map(commentsPath));
  assert.equal(answer.deliveries.length, 3);
  for (const delivery of answer.deliveries) assert.equal(delivery.actor?.bot ?? false, false, delivery.item);
});

test(`a poll reads at most ${MAX_COMMENT_READS} tasks' comments, and the next poll gives the rest`, async () => {
  assert.ok(MAX_COMMENT_READS + 5 < PAGE_SIZE);
  const tasks = Array.from({ length: MAX_COMMENT_READS + 5 }, (_, index) => task(`t${index}`, CURSOR + 1000 * (index + 1)));
  const first = await poll([page(pagePath(CURSOR, 0), tasks), ...tasks.map((each) => comments(each.id, []))], CURSOR);
  assert.equal(first.server.seen.filter((seen) => seen.path.endsWith("/comment")).length, MAX_COMMENT_READS);
  assert.deepEqual(first.answer.deliveries.map((delivery) => delivery.item), tasks.slice(0, MAX_COMMENT_READS).map((each) => `clickup:${each.id}`));
  const next = tasks[MAX_COMMENT_READS - 1]!.date_updated;
  assert.equal(first.answer.cursor, next);
  const rest = tasks.slice(MAX_COMMENT_READS);
  const second = await poll([page(pagePath(Number(next), 0), rest), ...rest.map((each) => comments(each.id, []))], Number(next));
  assert.deepEqual(second.answer.deliveries.map((delivery) => delivery.item), rest.map((each) => `clickup:${each.id}`));
});

test("when the page cap stops a poll, the next poll reads again the last time it read, so a task that shares it is not lost", async () => {
  const pages: ReturnType<typeof newTask>[][] = [];
  let at = CURSOR;
  for (let index = 0; index < MAX_PAGES; index++) pages.push(Array.from({ length: PAGE_SIZE }, (_, row) => newTask(`p${index}-${row}`, (at += 1000))));
  const last = pages.at(-1)!;
  const shared = Number(last.at(-1)!.date_updated);
  const below = Number(last.at(-2)!.date_updated);
  const unread = newTask("unread", shared);
  const exchanges = pages.map((tasks, index) => page(pagePath(CURSOR, index), tasks));
  exchanges.push(page(pagePath(CURSOR, MAX_PAGES), [unread]));
  const first = await poll(exchanges, CURSOR);
  assert.equal(first.server.seen.length, MAX_PAGES);
  assert.equal(first.answer.cursor, String(below));
  const second = await poll([page(pagePath(below, 0), [last.at(-1)!, unread])], below);
  const items = second.answer.deliveries.map((delivery) => delivery.item);
  assert.deepEqual(items.sort(), [`clickup:${last.at(-1)!.id}`, "clickup:unread"]);
  const again = second.answer.deliveries.find((delivery) => delivery.item === `clickup:${last.at(-1)!.id}`)!;
  assert.ok(first.answer.deliveries.some((delivery) => delivery.id === again.id), "the task read twice keeps its id");
});

test("a token a request cannot carry fails the poll and the report with a sentence that does not name it", async () => {
  const token = "pk_secret_part\nrest";
  await assert.rejects(poll([page(pagePath(CURSOR, 0), [])], CURSOR, token), (error: Error) => {
    assert.match(error.message, /^Could not reach ClickUp for the task list/);
    assert.ok(!error.message.includes("pk_secret_part"), error.message);
    return true;
  });
  const report = { ...(recording("20-report-done.json").request as unknown as ReportCall), settings: { api: "http://127.0.0.1:9" }, secrets: { CLICKUP_TOKEN: token } };
  await assert.rejects(async () => clickup.report!(report), (error: Error) => {
    assert.match(error.message, /^Could not reach ClickUp for the comment on task 86c1aaa01/);
    assert.ok(!error.message.includes("pk_secret_part"), error.message);
    return true;
  });
});

test("an API address where nothing answers fails the poll with a sentence", async () => {
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const { port } = closed.address() as AddressInfo;
  await new Promise<void>((resolve) => closed.close(() => resolve()));
  const call = async () => clickup.poll!({ settings: { team: TEAM, api: `http://127.0.0.1:${port}` }, cursor: String(CURSOR), secrets: { CLICKUP_TOKEN: "pk_dana" } });
  await assert.rejects(call, /^Error: Could not reach ClickUp for the task list/);
});

test("a removed tag ClickUp gives in after, with nothing in before, is unlabeled", async () => {
  const deliveries = await receive(hook("tag_removed", { before: null, after: [{ name: "sous", tag_fg: "#800000", tag_bg: "#800000" }] }));
  assert.deepEqual(deliveries.map(({ id, kind, fields }) => ({ id, kind, fields })), [{ id: "2800797048554170900:sous", kind: "unlabeled", fields: { label: "sous" } }]);
});

test("a user with the id -1 is ClickBot, whatever its name, on webhook and on poll", async () => {
  const automation = { id: -1, username: "Automation", email: null };
  const [change] = await receive(hook("due_date", { before: null, after: "1765792800000" }, automation));
  assert.deepEqual(change!.actor, { name: "Automation", bot: true });
  const { answer } = await poll([page(pagePath(CURSOR, 0), [newTask("86c1aaa0f", CURSOR + 1000)].map((each) => ({ ...each, creator: automation })))], CURSOR);
  assert.deepEqual(answer.deliveries[0]!.actor, { name: "Automation", bot: true });
});
