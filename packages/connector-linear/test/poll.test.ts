// poll reads a Linear team's issues, their history and their comments from a cursor time, against a
// local stand-in for Linear's GraphQL API.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type Delivery, type PollAnswer } from "@sous-run/connector";
import { connector } from "../src/index.js";
import { idsOf, loadCase, startReplay, type Exchange, type Replay } from "./helpers/replay.js";

const SECRETS = { LINEAR_API_KEY: "lin_api_test" };

/** Runs poll on the exchanges, checks the answer's shape, and closes the server. */
async function poll(exchanges: Exchange[], cursor: string | null, settings: Record<string, unknown> = { team: "ENG" }): Promise<{ answer: PollAnswer; replay: Replay }> {
  const replay = await startReplay(exchanges);
  try {
    const answer = await connector.poll!({ settings: { ...settings, api: replay.api }, cursor, secrets: SECRETS });
    assert.deepEqual(checkAnswer("poll", answer), []);
    return { answer, replay };
  } finally {
    await replay.close();
  }
}

async function pollCase(file: string, cursor?: string | null): Promise<{ answer: PollAnswer; replay: Replay }> {
  const recorded = loadCase(file);
  return poll(recorded.exchanges, cursor === undefined ? recorded.cursor : cursor, recorded.settings);
}

function byKind(deliveries: Delivery[], kind: string, item: string): Delivery {
  const found = deliveries.find((delivery) => delivery.kind === kind && delivery.item === item);
  assert.ok(found, `no ${kind} delivery on ${item}`);
  return found;
}

/** A GraphQL answer of the issues query, one page. */
function issuesPage(nodes: unknown[], next: string | null): Exchange {
  return graphql({ viewer: { id: "me" }, issues: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } });
}

function commentsPage(nodes: unknown[], next: string | null): Exchange {
  return graphql({ comments: { nodes, pageInfo: { hasNextPage: next !== null, endCursor: next } } });
}

function graphql(data: unknown): Exchange {
  return { request: { method: "POST", path: "/graphql" }, response: { status: 200, body: { data } } };
}

/** An issue with one history entry that adds a label, both at the time given. */
function labeledIssue(n: number, at: string): unknown {
  return {
    id: `issue-${n}`, identifier: `ENG-${n}`, title: `Issue ${n}`, description: null, url: `https://linear.app/acme/issue/ENG-${n}`,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: at, state: { name: "Todo", type: "unstarted" }, labels: { nodes: [] },
    creator: null, botActor: null,
    history: { nodes: [{
      id: `history-${n}`, createdAt: at, actor: { id: "ada", name: "Ada", app: false }, botActor: null,
      addedLabels: [{ id: "label-1", name: "sous" }], removedLabels: null, fromState: null, toState: null, toAssignee: null,
      fromTitle: null, toTitle: null, updatedDescription: null,
    }] },
  };
}

test("a poll with no cursor reads no events and answers the latest time as its cursor", async () => {
  const recorded = loadCase("01-baseline.json");
  const { answer, replay } = await pollCase("01-baseline.json");
  assert.deepEqual(answer, { deliveries: [], cursor: recorded.expect.cursor });
  assert.equal(replay.requests.length, 1);
  assert.equal(replay.requests[0]!.headers.authorization, "lin_api_test");
  assert.deepEqual((replay.requests[0]!.body as { variables: unknown }).variables, { team: "ENG" });
});

test("a baseline on a team with nothing yet answers the start of time as its cursor", async () => {
  const { answer } = await poll([graphql({ issues: { nodes: [] }, comments: { nodes: [] } })], null);
  assert.deepEqual(answer, { deliveries: [], cursor: "1970-01-01T00:00:00.000Z" });
});

test("a poll from a cursor answers each kind once, oldest first, and moves the cursor to the latest event", async () => {
  const recorded = loadCase("02-poll.json");
  const { answer } = await pollCase("02-poll.json");
  assert.deepEqual(idsOf(answer.deliveries), recorded.expect.deliveries);
  assert.equal(answer.cursor, recorded.expect.cursor);
  const times = answer.deliveries.map((delivery) => Date.parse(delivery.at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

test("a poll pages the issues, then reads the comments, all after the cursor time", async () => {
  const { replay } = await pollCase("02-poll.json");
  const variables = replay.requests.map((request) => (request.body as { variables: Record<string, unknown> }).variables);
  assert.deepEqual(variables, [
    { team: "ENG", after: "2026-12-10T09:00:00.000Z", page: null },
    { team: "ENG", after: "2026-12-10T09:00:00.000Z", page: "eyJpZCI6ImUwOWMwZGUwIn0" },
    { team: "ENG", after: "2026-12-10T09:00:00.000Z", page: null },
  ]);
  const queries = replay.requests.map((request) => (request.body as { query: string }).query);
  assert.match(queries[0]!, /issues\(/);
  assert.match(queries[0]!, /history\(/);
  assert.match(queries[2]!, /comments\(/);
});

test("each kind of a poll gives its fields, the issue's state and labels, and the service's time", async () => {
  const { answer } = await pollCase("02-poll.json");
  const deliveries = answer.deliveries;
  const raw = loadCase("02-poll.json").exchanges;
  const eng12 = raw[0].response.body.data.issues.nodes[0];

  const labeled = byKind(deliveries, "labeled", "linear:ENG-12");
  assert.deepEqual({ ...labeled, raw: undefined }, {
    id: "4157a12a-0000-4000-8000-000000000001:labeled:1abe1500-0000-4000-8000-000000000001",
    source: "linear", kind: "labeled", item: "linear:ENG-12",
    actor: { name: "Ada Lovelace", bot: false },
    title: "Add dark mode", body: "The settings page needs a dark theme.",
    link: "https://linear.app/acme/issue/ENG-12/add-dark-mode",
    at: "2026-12-11T11:00:00.000Z", labels: ["sous"],
    fields: { label: "sous", state: "Todo" },
    raw: undefined,
  });
  assert.deepEqual(labeled.raw, eng12.history.nodes[2]);

  const opened = byKind(deliveries, "opened", "linear:ENG-12");
  assert.equal(opened.id, `${eng12.id}:opened`);
  assert.equal(opened.at, eng12.createdAt);
  assert.deepEqual(opened.actor, { name: "Ada Lovelace", bot: false });
  assert.equal(opened.body, "The settings page needs a dark theme.");
  assert.deepEqual(opened.fields, { state: "Todo" });
  assert.equal((opened.raw as { history?: unknown }).history, undefined);
  assert.equal((opened.raw as { identifier: string }).identifier, "ENG-12");

  assert.deepEqual(byKind(deliveries, "assigned", "linear:ENG-12").fields, { assignee: "Grace Hopper", state: "Todo" });
  assert.deepEqual(byKind(deliveries, "updated", "linear:ENG-12").fields, { state: "Todo" });
  assert.deepEqual(byKind(deliveries, "unlabeled", "linear:ENG-9").fields, { label: "bug", state: "Done" });
  assert.deepEqual(byKind(deliveries, "closed", "linear:ENG-9").fields, { state: "Done" });
  assert.deepEqual(byKind(deliveries, "reopened", "linear:ENG-4").fields, { state: "In Progress" });
  assert.deepEqual(byKind(deliveries, "reopened", "linear:ENG-4").actor, { name: "Ada Lovelace", bot: false });

  const commented = byKind(deliveries, "commented", "linear:ENG-12");
  assert.equal(commented.body, "I can take this.");
  assert.deepEqual(commented.fields, { comment: "I can take this.", state: "Todo" });
  assert.equal(commented.link, "https://linear.app/acme/issue/ENG-12/add-dark-mode#comment-c0111e00");
  assert.equal(commented.at, "2026-12-11T14:00:00.000Z");
  assert.deepEqual(commented.labels, ["sous"]);
  assert.deepEqual(commented.actor, { name: "Grace Hopper", bot: false });
  assert.equal(commented.title, "Add dark mode");
});

test("an event by the token's own user, by an app user or by an integration is a bot's", async () => {
  const { answer } = await pollCase("02-poll.json");
  assert.deepEqual(byKind(answer.deliveries, "closed", "linear:ENG-9").actor, { name: "sous", bot: true });
  assert.deepEqual(byKind(answer.deliveries, "commented", "linear:ENG-9").actor, { name: "sous", bot: true });
  assert.deepEqual(byKind(answer.deliveries, "unlabeled", "linear:ENG-9").actor, { name: "GitHub", bot: true });

  const issue = labeledIssue(1, "2026-12-11T00:00:00.000Z") as { history: { nodes: { actor: unknown }[] } };
  issue.history.nodes[0]!.actor = { id: "zapier", name: "Zapier", app: true };
  const unnamed = labeledIssue(2, "2026-12-11T00:00:01.000Z") as { history: { nodes: { actor: unknown; botActor: unknown }[] } };
  unnamed.history.nodes[0]!.actor = null;
  unnamed.history.nodes[0]!.botActor = { name: null, type: "workflow" };
  const { answer: apps } = await poll([issuesPage([unnamed, issue], null), commentsPage([], null)], "2026-12-10T00:00:00.000Z");
  assert.deepEqual(apps.deliveries.map((delivery) => delivery.actor), [{ name: "Zapier", bot: true }, { name: "workflow", bot: true }]);
});

test("paging stops at the first event at or before the cursor", async () => {
  const cursor = "2026-12-10T00:00:00.000Z";
  // Every request is POST /graphql, so the server answers in order: the page poll must not read
  // comes last.
  const { answer, replay } = await poll([
    issuesPage([labeledIssue(2, "2026-12-11T00:00:00.000Z"), labeledIssue(1, cursor)], "next-issues"),
    commentsPage([], null),
    issuesPage([labeledIssue(0, "2026-12-09T00:00:00.000Z")], null),
  ], cursor);
  assert.deepEqual(answer.deliveries.map((delivery) => delivery.item), ["linear:ENG-2"]);
  assert.equal(replay.requests.length, 2);
  assert.match((replay.requests[1]!.body as { query: string }).query, /comments\(/);
  assert.equal(answer.cursor, "2026-12-11T00:00:00.000Z");
});

test("paging reads at most five pages of issues and five of comments", async () => {
  // The server answers in order, so the sixth page of each list, which poll must not read, comes last.
  const pages: Exchange[] = [];
  for (let n = 1; n <= 5; n++) pages.push(issuesPage([labeledIssue(n, `2026-12-1${n}T00:00:00.000Z`)], `issues-${n}`));
  for (let n = 1; n <= 5; n++) pages.push(commentsPage([], `comments-${n}`));
  pages.push(issuesPage([labeledIssue(6, "2026-12-16T00:00:00.000Z")], "issues-6"), commentsPage([], "comments-6"));
  const { answer, replay } = await poll(pages, "2026-12-01T00:00:00.000Z");
  const queries = replay.requests.map((request) => (request.body as { query: string }).query);
  assert.equal(queries.filter((query) => /issues\(/.test(query)).length, 5);
  assert.equal(queries.filter((query) => /comments\(/.test(query)).length, 5);
  assert.equal(answer.deliveries.length, 5);
  assert.equal(answer.cursor, "2026-12-15T00:00:00.000Z");
});

test("a poll from the cursor of the poll before it gives only the later events", async () => {
  const first = await pollCase("02-poll.json");
  const recorded = loadCase("03-restart.json");
  const { answer } = await pollCase("03-restart.json", first.answer.cursor);
  assert.deepEqual(idsOf(answer.deliveries), recorded.expect.deliveries);
  assert.equal(answer.cursor, recorded.expect.cursor);
  const before = new Set(first.answer.deliveries.map((delivery) => delivery.id));
  assert.ok(answer.deliveries.every((delivery) => !before.has(delivery.id)));
});

test("the same poll twice gives the same ids", async () => {
  const one = await pollCase("02-poll.json");
  const two = await pollCase("02-poll.json");
  assert.deepEqual(one.answer.deliveries.map((delivery) => delivery.id), two.answer.deliveries.map((delivery) => delivery.id));
});

test("a poll without a team, or with an api that is not text, is refused with a sentence", async () => {
  await assert.rejects(poll([], null, {}), /settings\.team/);
  await assert.rejects(poll([], null, { team: 7 }), /settings\.team/);
  await assert.rejects(async () => connector.poll!({ settings: { team: "ENG", api: 7 }, cursor: null, secrets: SECRETS }), /settings\.api/);
});

test("Linear's refusal of a poll is an error with its sentence", async () => {
  const refused: Exchange = { request: { method: "POST", path: "/graphql" }, response: { status: 401, body: { errors: [{ message: "Authentication required, not authenticated" }] } } };
  await assert.rejects(poll([refused], null), /Authentication required, not authenticated/);
  const failed = graphql(null);
  failed.response.body = { data: null, errors: [{ message: "Field 'nope' doesn't exist" }] };
  await assert.rejects(poll([failed], "2026-12-10T00:00:00.000Z"), /Field 'nope' doesn't exist/);
});
