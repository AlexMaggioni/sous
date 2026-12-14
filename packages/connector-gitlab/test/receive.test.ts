// receive: the X-Gitlab-Token proof, and the mapping of each Issue Hook and Note Hook case of
// recordings/ to deliveries.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { checkDelivery } from "@sous-run/connector";
import { hookDeliveries } from "../src/index.js";
import { accepted, brief, receive } from "./helpers/call.js";
import { recording } from "./helpers/replay.js";

const cases = readdirSync(new URL("../recordings/", import.meta.url)).filter((file) => recording(file).verb === "receive");
const opened = recording("10-receive-opened.json");
const hook = { "x-gitlab-event": "Issue Hook", "content-type": "application/json" };

test("each receive case of recordings/ is accepted with its deliveries, or refused when it expects so", async () => {
  assert.ok(cases.length >= 9, cases.join(", "));
  for (const file of cases) {
    const it = recording(file);
    if (it.expect?.accept === false) {
      assert.equal(it.prove, undefined, file);
      assert.equal((await receive(it.body, it.headers!, it.settings)).accept, false, file);
      continue;
    }
    assert.deepEqual(it.prove, { secret: "GITLAB_WEBHOOK_SECRET", header: "x-gitlab-token" }, file);
    const answer = await receive(it.body, { ...it.headers, "x-gitlab-token": "test-secret" }, it.settings);
    const deliveries = accepted(answer);
    for (const delivery of deliveries) assert.deepEqual(checkDelivery(delivery), [], `${file} ${delivery.id}`);
    assert.deepEqual(brief(deliveries), it.expect!.deliveries, file);
  }
});

test("receive refuses a missing token, a wrong one, and one with a byte changed", async () => {
  const refused = async (headers: Record<string, string>) => {
    const answer = await receive(opened.body, headers);
    assert.equal(answer.accept, false);
    return (answer as { why: string }).why;
  };
  assert.match(await refused(hook), /X-Gitlab-Token/);
  assert.match(await refused({ ...hook, "x-gitlab-token": "another-secret" }), /X-Gitlab-Token/);
  const changed = await refused({ ...hook, "x-gitlab-token": "test-secreu" });
  assert.match(changed, /X-Gitlab-Token/);
  assert.doesNotMatch(changed, /test-secre/);
  assert.match(await refused({ ...hook, "x-gitlab-token": "test-secret " }), /X-Gitlab-Token/);
  assert.match(await refused({ ...hook, "x-gitlab-token": "" }), /X-Gitlab-Token/);
});

test("receive accepts a good token and refuses a body that is not JSON", async () => {
  assert.equal(accepted(await receive(opened.body, { ...hook, "x-gitlab-token": "test-secret" })).length, 1);
  const answer = await receive("{not json", { ...hook, "x-gitlab-token": "test-secret" });
  assert.equal(answer.accept, false);
  assert.match((answer as { why: string }).why, /JSON/);
});

test("an Issue Hook gives every field of its delivery", async () => {
  const [delivery] = accepted(await receive(opened.body, { ...hook, "x-gitlab-token": "test-secret" }, opened.settings));
  assert.deepEqual(delivery, {
    id: "issue-1004-2026-12-12T09:00:00.000Z-opened",
    source: "gitlab",
    kind: "opened",
    item: "gitlab:acme/app#4",
    actor: { name: "dana", bot: false },
    title: "Fix the login page",
    body: "The login page loops.",
    link: "https://gitlab.com/acme/app/-/issues/4",
    at: "2026-12-12T09:00:00.000Z",
    labels: ["sous"],
    fields: { state: "opened" },
    raw: opened.body,
  });
});

test("an update gives the label, the assignee and the state in its fields", () => {
  const context = { project: "acme/app" };
  const labels = hookDeliveries(recording("13-receive-labels.json").body, context);
  assert.deepEqual(
    labels.map((delivery) => delivery.fields),
    [
      { state: "opened", label: "bug" },
      { state: "opened", label: "triage" },
    ],
  );
  assert.deepEqual(labels[0]?.labels, ["sous", "bug"]);
  const [assigned] = hookDeliveries(recording("14-receive-assigned.json").body, context);
  assert.deepEqual(assigned?.fields, { state: "opened", assignee: "lee" });
  const [closed] = hookDeliveries(recording("11-receive-closed.json").body, context);
  assert.deepEqual(closed?.fields, { state: "closed" });
  const [updated] = hookDeliveries(recording("15-receive-updated.json").body, context);
  assert.equal(updated?.title, "Fix the login page loop");
  assert.deepEqual(updated?.fields, { state: "opened" });
});

test("a Note Hook on an issue gives commented with the id a poll gives the same note", () => {
  const it = recording("16-receive-commented.json");
  const [delivery] = hookDeliveries(it.body, { project: "acme/app" });
  assert.deepEqual(delivery, {
    id: "note-505",
    source: "gitlab",
    kind: "commented",
    item: "gitlab:acme/app#4",
    actor: { name: "dana", bot: false },
    title: "Fix the login page loop",
    body: "Please take this one.",
    link: "https://gitlab.com/acme/app/-/issues/4#note_505",
    at: "2026-12-12T10:00:00.000Z",
    labels: ["sous", "bug"],
    fields: { state: "opened", comment: "Please take this one." },
    raw: it.body,
  });
});

test("a hook from sous's own account or a bot user is marked bot, by the user setting or the bot name", () => {
  const body = recording("16-receive-commented.json").body as { user: object };
  const [self] = hookDeliveries(body, { project: "acme/app", self: "dana" });
  assert.deepEqual(self?.actor, { name: "dana", bot: true });
  const bot = { ...body, user: { id: 95, name: "Triage token", username: "project_42_bot_4ffca233d8298ea1" } };
  assert.deepEqual(hookDeliveries(bot, { project: "acme/app" })[0]?.actor, { name: "project_42_bot_4ffca233d8298ea1", bot: true });
});

test("the user setting marks the hooks of the account it names as a bot's", async () => {
  const it = recording("16-receive-commented.json");
  const headers = { ...it.headers, "x-gitlab-token": "test-secret" };
  const [delivery] = accepted(await receive(it.body, headers, { project: "acme/app", user: "dana" }));
  assert.deepEqual(delivery?.actor, { name: "dana", bot: true });
});

test("a hook with no project setting names the item by the project's path", () => {
  const [delivery] = hookDeliveries(opened.body, { project: "" });
  assert.equal(delivery?.item, "gitlab:acme/app#4");
});

test("a system note, an edited note and a hook it does not map give no deliveries", () => {
  const note = recording("16-receive-commented.json").body as { object_attributes: object };
  const context = { project: "acme/app" };
  assert.deepEqual(hookDeliveries({ ...note, object_attributes: { ...note.object_attributes, system: true } }, context), []);
  assert.deepEqual(hookDeliveries({ ...note, object_attributes: { ...note.object_attributes, action: "update" } }, context), []);
  assert.deepEqual(hookDeliveries({ object_kind: "push", ref: "refs/heads/main" }, context), []);
  assert.deepEqual(hookDeliveries({ object_kind: "issue" }, context), []);
  assert.deepEqual(hookDeliveries(null, context), []);
});

test("a webhook time with a space and UTC becomes an ISO time", () => {
  const body = opened.body as { object_attributes: object };
  const old = { ...body, object_attributes: { ...body.object_attributes, updated_at: "2026-12-12 09:00:00 UTC" } };
  const [delivery] = hookDeliveries(old, { project: "acme/app" });
  assert.equal(delivery?.at, "2026-12-12T09:00:00Z");
  assert.deepEqual(checkDelivery(delivery), []);
});
