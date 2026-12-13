// Who is a bot, design choice 38: an account GitHub flags as a bot, a comment that holds the mark
// of a sous report, or an account the self setting names. The token's own user is not a bot, on
// poll or on webhook, so the owner's own token and own label start a run. Poll gives no comments,
// since GitHub's issue events list has none, so the mark applies on webhooks alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer, type Delivery } from "@sous-run/connector";
import { connector, MARK } from "../src/index.js";
import { readCase, runReceive, runReport } from "./helpers/cases.js";
import { replay, type Exchange } from "./helpers/replay.js";

const page = "/repos/acme/app/issues/events?per_page=100";
const owner = { login: "alex", id: 8801, type: "User" };
const machine = { login: "sous-machine", id: 8802, type: "User" };
const tokenUser: Exchange = { request: { method: "GET", path: "/user" }, response: { status: 200, body: owner } };

/** A labeled event on issue 3 of acme/app, by `actor`. */
function event(id: number, actor: typeof owner) {
  return {
    id,
    node_id: `IE_${id}`,
    event: "labeled",
    actor,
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
      updated_at: "2026-12-13T10:00:00Z",
    },
  };
}

/** Polls acme/app from cursor 10 against one page and the token's user, and gives the deliveries and the paths read. */
async function pollFrom10(events: object[], settings: Record<string, unknown> = {}) {
  const server = await replay([tokenUser, { request: { method: "GET", path: page }, response: { status: 200, body: events } }]);
  try {
    const answer = await connector.poll({ settings: { repo: "acme/app", ...settings, api: server.api }, cursor: "10", secrets: { GITHUB_TOKEN: "test-token" } });
    assert.deepEqual(checkAnswer("poll", answer), []);
    return { deliveries: answer.deliveries, paths: server.seen.map(({ path }) => path) };
  } finally {
    await server.close();
  }
}

/** The deliveries of a recorded webhook case after `change` edits its body. */
async function hook(name: string, change: (body: Record<string, unknown>) => Record<string, unknown>, settings: Record<string, unknown> = {}): Promise<Delivery[]> {
  const one = readCase(name);
  const answer = await runReceive({ ...one, body: change(structuredClone(one.body) as Record<string, unknown>), settings });
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: Delivery[] }).deliveries;
}

test("on poll, an event by the token's own user is not a bot's, and poll never asks GitHub who the token is", async () => {
  const { deliveries, paths } = await pollFrom10([event(11, owner), event(10, owner)]);
  assert.deepEqual(deliveries.map((one) => one.actor), [{ name: "alex", bot: false }]);
  assert.deepEqual(paths, [page]);
});

test("on poll, an account the self setting names is a bot's, with no lookup of the token's user", async () => {
  const { deliveries, paths } = await pollFrom10([event(12, machine), event(11, owner), event(10, owner)], { self: ["sous-machine"] });
  assert.deepEqual(
    deliveries.map((one) => [one.id, one.actor]),
    [
      ["11", { name: "alex", bot: false }],
      ["12", { name: "sous-machine", bot: true }],
    ],
  );
  assert.deepEqual(paths, [page]);
});

test("on a webhook, the token's own user is not a bot's, and an account the self setting names is", async () => {
  const byOwner = (body: Record<string, unknown>) => ({ ...body, sender: owner });
  assert.deepEqual((await hook("11-receive-labeled.json", byOwner))[0].actor, { name: "alex", bot: false });
  assert.deepEqual((await hook("11-receive-labeled.json", byOwner, { self: "alex" }))[0].actor, { name: "alex", bot: true });
});

test("on a webhook, a comment that holds the report's mark is a bot's, and the same account's other comment is not", async () => {
  const comment = (text: string) => (body: Record<string, unknown>) => ({ ...body, sender: owner, comment: { ...(body.comment as object), user: owner, body: text } });
  assert.deepEqual((await hook("18-receive-commented.json", comment(`The run started.\n\n${MARK}`)))[0].actor, { name: "alex", bot: true });
  assert.deepEqual((await hook("18-receive-commented.json", comment("Please start on this one.")))[0].actor, { name: "alex", bot: false });
});

test("the report's comment ends with the mark, as the recorded report case shows", async () => {
  const recorded = readCase("30-report-comment.json");
  const sent = (recorded.exchanges![0].request as { body: { body: string } }).body.body;
  assert.ok(sent.endsWith(`\n\n${MARK}`), sent);
  const seen = await runReport(recorded);
  assert.equal(JSON.parse(seen[0].body).body, sent);
});
