// The re-review's finding: more updated tasks than the comment reads allow, in one millisecond.
// Poll gives the rest of that millisecond's tasks without the comment check, so none is lost.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MAX_COMMENT_READS, clickup } from "../src/index.js";
import { replay, type Exchange, type Replay } from "./helpers/replay.js";

const TEAM = "9012345678";
const BASE = 1765620000000;
const servers: Replay[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

const pagePath = (cursor: number) =>
  `/v2/team/${TEAM}/task?order_by=updated&reverse=true&subtasks=true&include_closed=true&date_updated_gt=${cursor}&page=0`;

/** A task made before the cursor and updated at `updated`, so poll gives it as updated. */
function task(id: string, updated: number) {
  return {
    id,
    name: `Task ${id}`,
    text_content: "",
    status: { status: "in progress", color: "#4194f6", type: "custom", orderindex: 1 },
    date_created: "1765000000000",
    date_updated: String(updated),
    date_closed: null,
    date_done: null,
    creator: { id: 81234567, username: "Dana Reyes", email: "dana@example.com" },
    tags: [],
    url: `https://app.clickup.com/t/${id}`,
  };
}

/** A poll from `cursor` over one page of tasks, where every task's comments are empty. */
async function poll(cursor: number, tasks: ReturnType<typeof task>[]) {
  const exchanges: Exchange[] = [{ request: { method: "GET", path: pagePath(cursor) }, response: { status: 200, body: { tasks } } }];
  for (const each of tasks) exchanges.push({ request: { method: "GET", path: `/v2/task/${each.id}/comment` }, response: { status: 200, body: { comments: [] } } });
  const server = await replay(exchanges);
  servers.push(server);
  const answer = await clickup.poll!({ settings: { team: TEAM, api: server.api }, cursor: String(cursor), secrets: { CLICKUP_TOKEN: "pk_dana" } });
  const reads = server.seen.filter((seen) => seen.path.endsWith("/comment")).length;
  return { answer, reads };
}

/** The tasks ClickUp gives for a cursor: those updated after it, oldest first. */
const after = (tasks: ReturnType<typeof task>[], cursor: number) => tasks.filter((each) => Number(each.date_updated) > cursor);

test(`more than ${MAX_COMMENT_READS} updated tasks in one millisecond all come, the ones past the reads without the check`, async () => {
  const group = Array.from({ length: MAX_COMMENT_READS + 10 }, (_, index) => task(`b${index}`, BASE + 5000));
  const tasks = [task("a", BASE + 1000), ...group];
  const delivered = new Set<string>();
  let cursor = BASE;
  for (let round = 0; round < 3; round++) {
    const { answer, reads } = await poll(cursor, after(tasks, cursor));
    assert.ok(reads <= MAX_COMMENT_READS, `round ${round + 1} read ${reads} comments`);
    for (const delivery of answer.deliveries) delivered.add(delivery.item!);
    cursor = Number(answer.cursor);
  }
  assert.deepEqual([...delivered].sort(), tasks.map((each) => `clickup:${each.id}`).sort());
  assert.equal(cursor, BASE + 5000);
});

test("when the reads run out inside a millisecond, the poll stops after it, and the next poll gives the later tasks", async () => {
  const group = Array.from({ length: MAX_COMMENT_READS + 3 }, (_, index) => task(`c${index}`, BASE + 5000));
  const later = [task("d0", BASE + 9000), task("d1", BASE + 9500)];
  const first = await poll(BASE, [...group, ...later]);
  assert.equal(first.reads, MAX_COMMENT_READS);
  assert.deepEqual(first.answer.deliveries.map((delivery) => delivery.item).sort(), group.map((each) => `clickup:${each.id}`).sort());
  assert.equal(first.answer.cursor, String(BASE + 5000));
  const second = await poll(BASE + 5000, later);
  assert.deepEqual(second.answer.deliveries.map((delivery) => delivery.item), ["clickup:d0", "clickup:d1"]);
});
