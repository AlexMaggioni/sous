// The mapping of GitLab's payloads to deliveries, with no server: bots, times, and each kind and
// field of a poll's event, label event and note.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDelivery } from "@sous-run/connector";
import {
  eventDelivery,
  isBot,
  isoTime,
  labelDelivery,
  type GitLabEvent,
  type GitLabIssue,
  type GitLabLabelEvent,
} from "../src/index.js";

const context = { project: "acme/app", self: "sous-reporter" };
const dana = { id: 7, name: "Dana Ruiz", username: "dana" };
const issue: GitLabIssue = {
  id: 1003,
  iid: 3,
  title: "Add dark mode",
  description: "The settings page needs a dark theme.",
  state: "opened",
  labels: ["sous", "bug"],
  updated_at: "2026-12-11T10:08:00.000Z",
  web_url: "https://gitlab.com/acme/app/-/issues/3",
};
const issueEvent = (id: number, action_name: string, at: string, author = dana): GitLabEvent => ({
  id,
  action_name,
  target_iid: 3,
  target_type: "Issue",
  target_title: "Add dark mode",
  created_at: at,
  author,
  author_username: author.username,
});

test("isBot is true for the account the user setting names and for a project or group token's bot user", () => {
  assert.equal(isBot("sous-reporter", "sous-reporter"), true);
  assert.equal(isBot("project_42_bot_4ffca233d8298ea1"), true);
  assert.equal(isBot("group_7_bot_9a1b2c3d4e5f6a7b"), true);
  assert.equal(isBot("dana", "sous-reporter"), false);
  assert.equal(isBot("dana"), false);
  assert.equal(isBot("project_bot_fan"), false);
});

test("isoTime keeps an ISO time and turns GitLab's webhook times into ISO times with a zone", () => {
  assert.equal(isoTime("2026-12-11T10:00:00.000Z"), "2026-12-11T10:00:00.000Z");
  assert.equal(isoTime("2013-12-03 17:15:43 UTC"), "2013-12-03T17:15:43Z");
  assert.equal(isoTime("2013-12-03 17:15:43 +0100"), "2013-12-03T17:15:43+01:00");
  assert.equal(isoTime("2013-12-03T17:15:43-0530"), "2013-12-03T17:15:43-05:30");
  for (const text of ["2013-12-03 17:15:43 UTC", "2013-12-03 17:15:43 +0100"]) {
    assert.deepEqual(checkDelivery({ id: "x", source: "gitlab", kind: "opened", at: isoTime(text), raw: null }), []);
    assert.equal(Number.isNaN(Date.parse(isoTime(text))), false);
  }
});

test("an issue event gives opened, closed or reopened with every field", () => {
  for (const [action, kind, state] of [
    ["opened", "opened", "opened"],
    ["created", "opened", "opened"],
    ["closed", "closed", "closed"],
    ["reopened", "reopened", "opened"],
  ] as const) {
    const event = issueEvent(203, action, "2026-12-11T10:00:00.000Z");
    const delivery = eventDelivery(event, context, issue);
    assert.ok(delivery, action);
    assert.deepEqual(checkDelivery(delivery), []);
    assert.deepEqual(delivery, {
      id: "event-203",
      source: "gitlab",
      kind,
      item: "gitlab:acme/app#3",
      actor: { name: "dana", bot: false },
      title: "Add dark mode",
      ...(kind === "opened" ? { body: "The settings page needs a dark theme." } : {}),
      link: "https://gitlab.com/acme/app/-/issues/3",
      at: "2026-12-11T10:00:00.000Z",
      labels: ["sous", "bug"],
      fields: { state },
      raw: event,
    });
  }
});

test("an issue event with no issue at hand still names the item, the title and the actor", () => {
  const event = issueEvent(206, "closed", "2026-12-11T10:06:00.000Z", { id: 90, name: "sous", username: "sous-reporter" });
  const delivery = eventDelivery(event, context);
  assert.ok(delivery);
  assert.deepEqual(checkDelivery(delivery), []);
  assert.equal(delivery.item, "gitlab:acme/app#3");
  assert.equal(delivery.title, "Add dark mode");
  assert.deepEqual(delivery.actor, { name: "sous-reporter", bot: true });
  assert.deepEqual(delivery.fields, { state: "closed" });
  assert.equal(delivery.link, undefined);
});

test("a comment on an issue gives commented with the note's id, text and link", () => {
  const event: GitLabEvent = {
    id: 204,
    action_name: "commented on",
    target_iid: 501,
    target_type: "Note",
    target_title: null,
    created_at: "2026-12-11T10:04:00.000Z",
    author: dana,
    note: {
      id: 501,
      body: "Please take this one.",
      author: dana,
      created_at: "2026-12-11T10:04:00.000Z",
      system: false,
      noteable_type: "Issue",
      noteable_iid: 3,
    },
  };
  const delivery = eventDelivery(event, context, issue);
  assert.ok(delivery);
  assert.deepEqual(checkDelivery(delivery), []);
  assert.deepEqual(delivery, {
    id: "note-501",
    source: "gitlab",
    kind: "commented",
    item: "gitlab:acme/app#3",
    actor: { name: "dana", bot: false },
    title: "Add dark mode",
    body: "Please take this one.",
    link: "https://gitlab.com/acme/app/-/issues/3#note_501",
    at: "2026-12-11T10:04:00.000Z",
    labels: ["sous", "bug"],
    fields: { state: "opened", comment: "Please take this one." },
    raw: event,
  });
});

test("a system note, a note on a merge request and an event on a merge request give nothing", () => {
  const note = (over: object): GitLabEvent => ({
    id: 208,
    action_name: "commented on",
    target_type: "Note",
    created_at: "2026-12-11T10:09:00.000Z",
    author: dana,
    note: {
      id: 503,
      body: "added ~bug label",
      created_at: "2026-12-11T10:09:00.000Z",
      system: false,
      noteable_type: "Issue",
      noteable_iid: 3,
      ...over,
    },
  });
  assert.equal(eventDelivery(note({ system: true }), context, issue), null);
  assert.equal(eventDelivery(note({ noteable_type: "MergeRequest", noteable_iid: 9 }), context), null);
  const other = eventDelivery(issueEvent(209, "updated", "2026-12-11T10:10:00.000Z"), context, issue);
  assert.deepEqual([other?.id, other?.kind, other?.fields], ["event-209", "updated", { state: "opened" }]);
  assert.equal(eventDelivery({ ...issueEvent(210, "opened", "2026-12-11T10:10:00.000Z"), target_type: "MergeRequest" }, context), null);
});

test("a label event gives labeled or unlabeled with the label's name", () => {
  const event = (id: number, action: string, name: string, user = dana): GitLabLabelEvent => ({
    id,
    user,
    created_at: "2026-12-11T10:02:00.000Z",
    resource_type: "Issue",
    label: { id: 73, name },
    action,
  });
  const add = event(61, "add", "sous");
  assert.deepEqual(labelDelivery(add, issue, context), {
    id: "label-61",
    source: "gitlab",
    kind: "labeled",
    item: "gitlab:acme/app#3",
    actor: { name: "dana", bot: false },
    title: "Add dark mode",
    link: "https://gitlab.com/acme/app/-/issues/3",
    at: "2026-12-11T10:02:00.000Z",
    labels: ["sous", "bug"],
    fields: { state: "opened", label: "sous" },
    raw: add,
  });
  const remove = labelDelivery(event(62, "remove", "triage"), issue, context);
  assert.ok(remove);
  assert.deepEqual(checkDelivery(remove), []);
  assert.equal(remove.kind, "unlabeled");
  assert.deepEqual(remove.fields, { state: "opened", label: "triage" });
  const bot = labelDelivery(event(63, "add", "bug", { id: 95, name: "Triage token", username: "project_42_bot_4ffca233d8298ea1" }), issue, context);
  assert.deepEqual(bot?.actor, { name: "project_42_bot_4ffca233d8298ea1", bot: true });
  const deleted = labelDelivery({ ...add, id: 64, label: null }, issue, context);
  assert.deepEqual(deleted?.fields, { state: "opened", label: null });
  assert.equal(labelDelivery({ ...add, action: "move" }, issue, context), null);
});
