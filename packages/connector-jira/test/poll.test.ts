import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { checkAnswer, type PollAnswer } from "@sous-run/connector";
import { jira, MARGIN_MS, PAGE_CAP } from "../src/index.js";
import { recording, replay, settingsOf, type Sent } from "./helpers/replay.js";

let restore = () => {};
afterEach(() => restore());

/** Runs a recorded poll case from a cursor, and gives the answer and the requests it made. */
async function pollCase(
  file: string,
  cursor: string | null,
  extra: Record<string, unknown> = {},
): Promise<{ answer: PollAnswer; sent: Sent[]; unused: number }> {
  const recorded = recording(file);
  const fake = replay(recorded.exchanges ?? []);
  restore = fake.restore;
  try {
    const answer = await jira.poll({ settings: { ...settingsOf(file), ...extra }, cursor, secrets: recorded.secrets });
    assert.deepEqual(checkAnswer("poll", answer), []);
    return { answer, sent: fake.sent, unused: fake.unused().length };
  } finally {
    fake.restore();
  }
}

const brief = (answer: PollAnswer) => answer.deliveries.map(({ id, kind, item }) => ({ id, kind, item }));

test("a poll with no cursor is the baseline: no deliveries, and a cursor a margin behind the latest change", async () => {
  const { answer, sent, unused } = await pollCase("01-baseline.json", null);
  assert.deepEqual(answer.deliveries, []);
  assert.equal(answer.cursor, recording("01-baseline.json").expect?.cursor);
  assert.deepEqual(JSON.parse(answer.cursor), {
    at: new Date(Date.parse("2026-12-10T09:00:00.000Z") - MARGIN_MS).toISOString(),
    given: { "history:10020:labeled:triage": "2026-12-10T09:00:00.000+00:00" },
  });
  assert.equal(sent.length, 1);
  assert.equal(new URL(`http://x${sent[0].path}`).searchParams.get("jql"), '(project = "ENG") ORDER BY updated DESC');
  assert.equal(unused, 0);
});

test("a poll from the baseline gives each kind once, oldest first, and the cursor of the newest", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer, unused } = await pollCase("02-events.json", baseline.answer.cursor);
  const expected = recording("02-events.json").expect!;
  assert.deepEqual(brief(answer), expected.deliveries);
  assert.equal(answer.cursor, expected.cursor);
  assert.equal(unused, 0);
  const times = answer.deliveries.map((delivery) => Date.parse(delivery.at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(answer.deliveries.every((delivery) => delivery.source === "jira"));
});

test("the poll maps each kind's actor, title, body, link, labels and fields", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer } = await pollCase("02-events.json", baseline.answer.cursor);
  const byId = new Map(answer.deliveries.map((delivery) => [delivery.id, delivery]));
  const ana = { name: "Ana Lima", bot: false };
  const link = "https://acme.atlassian.net/browse/ENG-3";

  const opened = byId.get("opened:10003")!;
  assert.deepEqual(
    { actor: opened.actor, title: opened.title, body: opened.body, link: opened.link, at: opened.at, labels: opened.labels, fields: opened.fields },
    { actor: ana, title: "Add a dark mode", body: "The settings page needs a dark theme.", link, at: "2026-12-11T10:00:00.000+00:00", labels: ["sous"], fields: { state: "In Progress" } },
  );
  assert.deepEqual(byId.get("history:10030:labeled:sous")!.fields, { label: "sous", state: "In Progress" });
  assert.deepEqual(byId.get("history:10030:labeled:sous")!.actor, ana);
  assert.equal(byId.get("history:10030:labeled:sous")!.at, "2026-12-11T10:05:00.000+00:00");
  assert.deepEqual(byId.get("history:10030:assignee")!.fields, { assignee: "Ana Lima", state: "In Progress" });
  assert.deepEqual(byId.get("history:10032:status")!.fields, { state: "Done" });
  assert.deepEqual(byId.get("history:10033:status")!.fields, { state: "In Progress" });
  assert.deepEqual(byId.get("history:10034:summary")!.fields, { field: "summary", state: "In Progress" });

  const commented = byId.get("comment:10100")!;
  assert.deepEqual(
    { body: commented.body, fields: commented.fields, link: commented.link, actor: commented.actor },
    { body: "Please start on this.", fields: { comment: "Please start on this.", state: "In Progress" }, link, actor: ana },
  );
  const unlabeled = byId.get("history:10021:unlabeled:triage")!;
  assert.deepEqual({ fields: unlabeled.fields, labels: unlabeled.labels }, { fields: { label: "triage", state: "To Do" }, labels: ["bug"] });
});

test("raw holds Jira's own history or comment for the event", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer } = await pollCase("02-events.json", baseline.answer.cursor);
  const first = recording("02-events.json").exchanges!.find((exchange) => exchange.request.path.startsWith("/rest/api/3/search/jql"))!;
  const page = first.response.body as { issues: { fields: { comment: { comments: unknown[] } }; changelog: { histories: { id: string }[] } }[] };
  const history = page.issues[0].changelog.histories.find((one) => one.id === "10030");
  assert.deepEqual(answer.deliveries.find((delivery) => delivery.id === "history:10030:labeled:sous")!.raw, history);
  assert.deepEqual(answer.deliveries.find((delivery) => delivery.id === "comment:10100")!.raw, page.issues[0].fields.comment.comments[0]);
});

test("a change by an app account, or a comment that carries the report's mark, is from a bot", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer } = await pollCase("02-events.json", baseline.answer.cursor);
  const bots = answer.deliveries.filter((delivery) => delivery.actor?.bot).map((delivery) => delivery.id);
  assert.deepEqual(bots, ["comment:10101", "history:10021:unlabeled:triage"]);
});

test("a change by the token's own user that is not a sous comment is not from a bot", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer, sent } = await pollCase("02-events.json", baseline.answer.cursor);
  const labeled = answer.deliveries.find((delivery) => delivery.id === "history:10040:labeled:docs")!;
  assert.deepEqual(labeled.actor, { name: "Sam Diaz", bot: false });
  assert.ok(!sent.some((request) => request.path.startsWith("/rest/api/3/myself")), "the poll does not look up the token's user");
});

test("a change by the account the account setting names is from a bot", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { answer } = await pollCase("02-events.json", baseline.answer.cursor, { account: "5b10ac8d82e05b22cc7d4ef5" });
  const byAna = answer.deliveries.filter((delivery) => delivery.actor?.name === "Ana Lima");
  assert.ok(byAna.length > 0);
  assert.ok(byAna.every((delivery) => delivery.actor?.bot === true));
  const labeled = answer.deliveries.find((delivery) => delivery.id === "history:10040:labeled:docs")!;
  assert.equal(labeled.actor?.bot, false);
});

test("paging reads the newest first and stops at the first issue older than the cursor's time", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { sent } = await pollCase("02-events.json", baseline.answer.cursor);
  const searches = sent.filter((request) => request.path.startsWith("/rest/api/3/search/jql"));
  assert.equal(searches.length, 2);
  assert.ok(!searches.some((request) => request.path.includes("CAEaAggE")), "the third page is never read");
  const jql = new URL(`http://x${searches[0].path}`).searchParams.get("jql");
  // A day before the cursor's time, which is a margin before the baseline's newest change.
  assert.equal(jql, '(project = "ENG") AND updated >= "2026-12-09 08:55" ORDER BY updated DESC');
});

test("each request signs in with the email and the API token", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const { sent } = await pollCase("02-events.json", baseline.answer.cursor);
  const basic = `Basic ${Buffer.from("sam@acme.test:test-token").toString("base64")}`;
  assert.ok(sent.every((request) => request.headers.authorization === basic));
});

test("a restart from the last cursor gives the later events once and none of the earlier", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const first = await pollCase("02-events.json", baseline.answer.cursor);
  const restart = await pollCase("03-restart.json", first.answer.cursor);
  const expected = recording("03-restart.json").expect!;
  assert.deepEqual(brief(restart.answer), expected.deliveries);
  assert.equal(restart.answer.cursor, expected.cursor);
  const earlier = new Set(first.answer.deliveries.map((delivery) => delivery.id));
  assert.ok(restart.answer.deliveries.every((delivery) => !earlier.has(delivery.id)));
  assert.equal(restart.unused, 0, "no status lookup when no status change is new");
});

test("the same poll twice gives the same ids", async () => {
  const baseline = await pollCase("01-baseline.json", null);
  const once = await pollCase("02-events.json", baseline.answer.cursor);
  const twice = await pollCase("02-events.json", baseline.answer.cursor);
  assert.deepEqual(brief(twice.answer), brief(once.answer));
  assert.equal(twice.answer.cursor, once.answer.cursor);
});

/** A Jira that has `pages` pages of one new issue each, and counts the searches. */
function endlessJira(pages: number): { searches: string[] } {
  const searches: string[] = [];
  const original = globalThis.fetch;
  restore = () => void (globalThis.fetch = original);
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = new URL(String(input));
    searches.push(url.search);
    const page = Number(url.searchParams.get("nextPageToken") ?? "0");
    const updated = new Date(Date.UTC(2026, 11, 12, 12 - page)).toISOString().replace("Z", "+0000");
    const issue = {
      id: String(100 + page),
      key: `ENG-${100 + page}`,
      fields: { summary: "New", status: { id: "1", name: "To Do" }, labels: [], creator: { accountId: "a", displayName: "A", accountType: "atlassian" }, created: updated, updated, comment: { comments: [] } },
      changelog: { histories: [] },
    };
    return Response.json({ issues: [issue], ...(page + 1 < pages ? { nextPageToken: String(page + 1) } : {}), isLast: page + 1 >= pages });
  };
  return { searches };
}

const SECRETS = { JIRA_EMAIL: "sam@acme.test", JIRA_API_TOKEN: "test-token" };
const OLD = JSON.stringify({ at: "2026-12-01T00:00:00.000+00:00", given: {} });

test(`one poll reads at most ${PAGE_CAP} pages`, async () => {
  const jira5 = endlessJira(PAGE_CAP + 2);
  const answer = await jira.poll({ settings: settingsOf("02-events.json"), cursor: OLD, secrets: SECRETS });
  assert.equal(jira5.searches.length, PAGE_CAP);
  assert.equal(answer.deliveries.length, PAGE_CAP);
  assert.deepEqual(JSON.parse(answer.cursor), {
    at: new Date(Date.parse("2026-12-12T12:00:00.000Z") - MARGIN_MS).toISOString(),
    given: { "opened:100": "2026-12-12T12:00:00.000+00:00" },
  });
});

test("a poll the page cap stops says so on stderr", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  endlessJira(PAGE_CAP + 2);
  await jira.poll({ settings: settingsOf("02-events.json"), cursor: OLD, secrets: SECRETS });
  assert.equal(error.mock.callCount(), 1);
  assert.match(String(error.mock.calls[0].arguments[0]), new RegExp(`${PAGE_CAP} pages`));
});

test("a poll whose last page is within the cap writes nothing to stderr", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  endlessJira(PAGE_CAP);
  const answer = await jira.poll({ settings: settingsOf("02-events.json"), cursor: OLD, secrets: SECRETS });
  assert.equal(answer.deliveries.length, PAGE_CAP);
  assert.equal(error.mock.callCount(), 0);
});

test("a jql setting takes the place of the project", async () => {
  const fake = endlessJira(1);
  const settings = { site: "https://acme.atlassian.net", api: "http://jira.test", jql: 'project = ENG AND labels = "sous"' };
  await jira.poll({ settings, cursor: OLD, secrets: SECRETS });
  const jql = new URLSearchParams(fake.searches[0]).get("jql");
  assert.equal(jql, '(project = ENG AND labels = "sous") AND updated >= "2026-11-30 00:00" ORDER BY updated DESC');
});

test("a poll whose settings lack what it needs fails with a sentence", async () => {
  endlessJira(1);
  const poll = (settings: Record<string, unknown>) => jira.poll({ settings, cursor: OLD, secrets: SECRETS });
  await assert.rejects(poll({ project: "ENG" }), /site/);
  await assert.rejects(poll({ site: "acme.atlassian.net", project: "ENG" }), /site/);
  await assert.rejects(poll({ site: "https://acme.atlassian.net" }), /project.*jql|jql.*project/);
  await assert.rejects(poll({ site: "https://acme.atlassian.net", jql: "project = ENG ORDER BY created" }), /ORDER BY/i);
  await assert.rejects(poll({ site: "https://acme.atlassian.net", project: 12 }), /project/);
});

test("a cursor this connector did not write fails with a sentence", async () => {
  endlessJira(1);
  await assert.rejects(jira.poll({ settings: settingsOf("02-events.json"), cursor: "12", secrets: SECRETS }), /cursor/);
});

test("an error answer from Jira fails the poll with its status", async () => {
  const original = globalThis.fetch;
  restore = () => void (globalThis.fetch = original);
  globalThis.fetch = async () => new Response('{"errorMessages":["Unauthorized"]}', { status: 401 });
  await assert.rejects(jira.poll({ settings: settingsOf("02-events.json"), cursor: OLD, secrets: SECRETS }), /401/);
});
