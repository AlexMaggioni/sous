// Who counts as a bot (design 6.5, choice 38): a GitLab bot user, a note that sous's own report
// wrote, which carries the report's mark, or the account the user setting names as sous's own.
// The token's own user is a person, so its other actions start runs.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReportRequest } from "@sous-run/connector";
import { eventDelivery, isBot, type GitLabEvent } from "../src/index.js";
import { accepted, poll, receive, report } from "./helpers/call.js";
import { recording, type Exchange } from "./helpers/replay.js";

const mark = "<!-- sous -->";
const later = recording("02-poll.json");
const commented = recording("16-receive-commented.json");
const hook = { ...commented.headers, "x-gitlab-token": "test-secret" };
const dana = { id: 7, name: "Dana Ruiz", username: "dana" };

/** The actor of each delivery of a poll answer, by the delivery's id. */
const actors = (deliveries: { id: string; actor?: unknown }[]) =>
  Object.fromEntries(deliveries.map((delivery) => [delivery.id, delivery.actor]));

/** The Note Hook of 16-receive-commented.json with another note text. */
const noteHook = (note: string) => {
  const body = commented.body as { object_attributes: object };
  return { ...body, object_attributes: { ...body.object_attributes, note } };
};

test("poll asks GitLab for no user, and the token's own user's actions are not a bot's", async () => {
  const user: Exchange = { request: { method: "GET", path: "/user" }, response: { status: 200, body: { id: 7, username: "dana" } } };
  const { answer, seen } = await poll([user, ...later.exchanges!], later.settings, later.cursor as string);
  assert.deepEqual(
    seen.filter((request) => request.path.startsWith("/user")),
    [],
  );
  const by = actors(answer.deliveries);
  for (const id of ["event-203", "label-61", "label-62", "note-501", "event-206", "event-207"]) {
    assert.deepEqual(by[id], { name: "dana", bot: false }, id);
  }
});

test("poll marks a note that carries the report's mark as a bot's, though the same user wrote it", async () => {
  const { answer } = await poll(later.exchanges!, later.settings, later.cursor as string);
  const by = actors(answer.deliveries);
  assert.deepEqual(by["note-502"], { name: "dana", bot: true });
  assert.deepEqual(by["note-501"], { name: "dana", bot: false });
});

test("a note event whose body ends with the mark is a bot's, and one that only quotes it is not", () => {
  const note = (id: number, body: string): GitLabEvent => ({
    id,
    action_name: "commented on",
    target_iid: id,
    target_type: "Note",
    created_at: "2026-12-11T10:05:00.000Z",
    author: dana,
    note: { id, body, author: dana, created_at: "2026-12-11T10:05:00.000Z", system: false, noteable_type: "Issue", noteable_iid: 3 },
  });
  const context = { project: "acme/app" };
  assert.deepEqual(eventDelivery(note(601, `sous started run r-1.\n\n${mark}\n`), context)?.actor, { name: "dana", bot: true });
  const quoted = `> sous started run r-1.\n> ${mark}\n\nWhy did it start?`;
  assert.deepEqual(eventDelivery(note(602, quoted), context)?.actor, { name: "dana", bot: false });
});

test("poll marks the account the user setting names as a bot's", async () => {
  const { answer } = await poll(later.exchanges!, { ...later.settings, user: "dana" }, later.cursor as string);
  const by = actors(answer.deliveries);
  for (const id of ["event-203", "label-61", "note-501", "note-502"]) {
    assert.deepEqual(by[id], { name: "dana", bot: true }, id);
  }
  assert.deepEqual(by["label-63"], { name: "project_42_bot_4ffca233d8298ea1", bot: true });
});

test("a Note Hook that carries the report's mark is a bot's, and the same user's other notes are not", async () => {
  const [marked] = accepted(await receive(noteHook(`sous finished run r-1.\n\n${mark}`), hook, commented.settings));
  assert.deepEqual(marked?.actor, { name: "dana", bot: true });
  const [plain] = accepted(await receive(commented.body, hook, commented.settings));
  assert.deepEqual(plain?.actor, { name: "dana", bot: false });
});

test("report ends the note with the mark, with a link and without one", async () => {
  const it = recording("20-report.json");
  const request = it.request as unknown as Omit<ReportRequest, "settings">;
  const sent = (seen: { body: string }[]) => (JSON.parse(seen[0]?.body ?? "{}") as { body: string }).body;
  const withLink = sent(await report(it.exchanges!, request, it.settings));
  assert.equal(withLink, `sous finished run r-1.\n\nhttps://gitlab.com/acme/app/-/merge_requests/9\n\n${mark}`);
  assert.equal((it.exchanges![0]?.request.body as { body: string }).body, withLink);
  const { link: _link, ...plain } = request;
  const notes = [{ request: { method: "POST", path: "/projects/acme%2Fapp/issues/3/notes" }, response: { status: 201, body: { id: 512 } } }];
  assert.equal(sent(await report(notes, plain)), `sous finished run r-1.\n\n${mark}`);
});

test("the bot names of older GitLab count, and a person's name that only starts like one does not", () => {
  for (const name of ["project_42_bot", "project_42_bot1", "project_42_bot_4ffca233", "group_7_bot_9a1b"]) assert.equal(isBot(name), true, name);
  for (const name of ["project_42_botany", "project_42", "dana"]) assert.equal(isBot(name), false, name);
});
