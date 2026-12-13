// Who counts as a bot (design choice 38): ClickBot, a comment sous's report wrote, and the account
// settings.user names. The token's own user is a person unless that setting names it.

import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Delivery, ReportCall } from "@sous-run/connector";
import { clickup } from "../src/index.js";
import { recording, replay, sign, type Exchange, type Replay } from "./helpers/replay.js";

const TEAM = "9012345678";
const CURSOR = "1765620000000";
const SECRET = "test-webhook-secret";
const dana = { id: 81234567, username: "Dana Reyes", email: "dana@example.com" };
const servers: Replay[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
});

/** The path of the first page of the tasks updated after the cursor. */
const pagePath = `/v2/team/${TEAM}/task?order_by=updated&reverse=true&subtasks=true&include_closed=true&date_updated_gt=${CURSOR}&page=0`;

/** A task Dana made after the cursor, so poll gives it as opened, with Dana as actor. */
const danasTask = {
  id: "86c1aaa09",
  name: "Add a dark theme",
  text_content: "",
  status: { status: "to do", color: "#d3d3d3", type: "open", orderindex: 0 },
  date_created: "1765620090000",
  date_updated: "1765620090000",
  date_closed: null,
  date_done: null,
  creator: dana,
  tags: [{ name: "sous", tag_fg: "#800000", tag_bg: "#800000" }],
  url: "https://app.clickup.com/t/86c1aaa09",
};

/** A poll over Dana's task, where the token is Dana's, as GET /v2/user would say. */
async function pollDanasTask(settings: Record<string, unknown>) {
  const exchanges: Exchange[] = [
    { request: { method: "GET", path: pagePath }, response: { status: 200, body: { tasks: [danasTask] } } },
    { request: { method: "GET", path: "/v2/user" }, response: { status: 200, body: { user: dana } } },
  ];
  const server = await replay(exchanges);
  servers.push(server);
  const answer = await clickup.poll!({ settings: { team: TEAM, ...settings, api: server.api }, cursor: CURSOR, secrets: { CLICKUP_TOKEN: "pk_dana" } });
  return { answer, server };
}

/** The deliveries of a signed webhook. */
async function receive(body: unknown, settings: Record<string, unknown> = {}): Promise<Delivery[]> {
  const raw = Buffer.from(JSON.stringify(body), "utf8");
  const answer = await clickup.receive!({ settings, headers: { "x-signature": sign(raw, SECRET) }, query: {}, body: raw, secrets: { CLICKUP_WEBHOOK_SECRET: SECRET } });
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: Delivery[] }).deliveries;
}

/** A webhook of a comment with this text, by a user. */
function commentHook(text: string, user: Record<string, unknown> = dana) {
  return {
    event: "taskCommentPosted",
    history_items: [
      {
        id: "2800803631413624990",
        type: 1,
        date: "1765620660000",
        field: "comment",
        parent_id: "901200001",
        data: {},
        source: null,
        user,
        before: null,
        after: "648893199",
        comment: { id: "648893199", date: "1765620660000", parent: "86c1aaa01", type: 1, comment: [{ text, attributes: {} }], text_content: text, user },
      },
    ],
    task_id: "86c1aaa01",
    webhook_id: "4b67ac88-e506-4a29-9d42-26e504e3435e",
  };
}

test("on poll, a task the token's own user made is a person's, and poll does not ask ClickUp who the token is", async () => {
  const { answer, server } = await pollDanasTask({});
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.actor), [{ name: "Dana Reyes", bot: false }]);
  assert.deepEqual(server.seen.map((seen) => seen.path), [pagePath]);
});

test("on poll, a task made by the account settings.user names is a bot's", async () => {
  for (const user of [81234567, "81234567"]) {
    const { answer, server } = await pollDanasTask({ user });
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.actor), [{ name: "Dana Reyes", bot: true }]);
    assert.deepEqual(server.seen.map((seen) => seen.path), [pagePath]);
  }
});

test("on poll, a settings.user that is not a user id is refused with a sentence", async () => {
  await assert.rejects(pollDanasTask({ user: "me" }), /settings\.user/);
});

test("on webhook, a change or a comment by the token's own user is a person's when no setting names it", async () => {
  const status = recording("13-receive-status-updated.json").body;
  assert.deepEqual((await receive(status)).map((delivery) => delivery.actor), [{ name: "Dana Reyes", bot: false }]);
  const comment = await receive(commentHook("Please also check the reset link.\n"));
  assert.deepEqual(comment.map(({ kind, actor }) => ({ kind, actor })), [{ kind: "commented", actor: { name: "Dana Reyes", bot: false } }]);
});

test("on webhook, a comment whose last line is the report's mark is a bot's, whoever posted it", async () => {
  for (const text of ["sous finished the run.\nReported by sous.\n", "sous started the run.\nReported by sous."]) {
    const [delivery] = await receive(commentHook(text));
    assert.deepEqual({ kind: delivery!.kind, actor: delivery!.actor }, { kind: "commented", actor: { name: "Dana Reyes", bot: true } }, text);
  }
  for (const text of ["Reported by sous. Then I fixed it.\n", "The run said: Reported by sous.\nI disagree.\n"]) {
    const [delivery] = await receive(commentHook(text));
    assert.equal(delivery!.actor!.bot, false, text);
  }
});

test("the report's comment carries the mark, and that comment coming back by webhook is a bot's", async () => {
  const recorded = recording("20-report-done.json");
  const path = "/v2/task/86c1aaa01/comment";
  const server = await replay([{ request: { method: "POST", path }, response: { status: 200, body: { id: "1", hist_id: "2", date: 1765620900000 } } }]);
  servers.push(server);
  await clickup.report!({ ...(recorded.request as unknown as ReportCall), settings: { api: server.api }, secrets: recorded.secrets });
  const posted = (JSON.parse(server.seen[0]!.body) as { comment_text: string }).comment_text;
  assert.equal(posted.split("\n").at(-1), "Reported by sous.");
  const [delivery] = await receive(commentHook(`${posted}\n`));
  assert.deepEqual(delivery!.actor, { name: "Dana Reyes", bot: true });
});
