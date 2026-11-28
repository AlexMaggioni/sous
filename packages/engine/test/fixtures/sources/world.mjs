// A fake source for the tests. It reads the world from the JSON file named in watch.file, and a
// test changes that file to make things happen. Each call adds its verb to <file>.calls.
//
// The world: { clock, items: [{ id, at, created, open, labels, author, trust, title, body, branch }],
//              fail, gap, next, pageSize, loudFirst, badEvent, sleepMs, endless, waitFor, nullCursor,
//              failGet, answerError }
// An item with gone: true is deleted. A poll leaves it out, and a get answers it is gone, with no
// event. failGet makes each get fail while polls still answer. answerError makes each call answer
// { error } with that text, as a source that passes on a service's error does.
// `at` is the clock of the item's last change. An item matches when it is open (unless watch.open
// is false), has every label of watch.labels, and its author is watch.author when that is set.
// An endless world says it has more on every poll.

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const request = JSON.parse(readFileSync(0, "utf8"));
const { verb, watch = {}, cursor } = request;
const answer = (value) => writeFileSync(process.env.SOUS_RESULT, JSON.stringify(value));

if (verb === "describe") {
  answer({
    kinds: ["matched", "updated"],
    starts: ["matched"],
    watch: { file: "the world file", labels: "labels the item must all have", author: "the author's name", open: "open items only, default true", new: "only items made after turn-on" },
  });
  process.exit(0);
}

const file = watch.file;
appendFileSync(`${file}.calls`, `${verb}\n`);
const world = JSON.parse(readFileSync(file, "utf8"));
if (world.sleepMs) await new Promise((resolve) => setTimeout(resolve, world.sleepMs));
if (world.fail) {
  process.stderr.write(`${world.fail}\n`);
  process.exit(1);
}
if (world.answerError) {
  answer({ error: world.answerError });
  process.exit(0);
}
if (world.waitFor) {
  answer({ error: "the world asks for a wait", wait: world.waitFor });
  process.exit(0);
}

// Why the item does not match the watch, or undefined when it does.
const mismatch = (item) => {
  if (item.gone) return "gone";
  if (watch.open !== false && item.open === false) return "closed";
  for (const label of watch.labels ?? []) if (!(item.labels ?? []).includes(label)) return `no label ${label}`;
  if (watch.author && item.author !== watch.author) return `the author is not ${watch.author}`;
  return undefined;
};
const toEvent = (item, kind) => ({
  id: `world-${item.id}-${kind}-${item.at}`,
  key: `world/item/${item.id}`,
  kind,
  at: new Date(Date.UTC(2026, 10, 26, 10, 0, item.at)).toISOString(),
  url: `https://world.test/items/${item.id}`,
  actor: { name: item.author ?? "me", trust: item.trust ?? "self" },
  item: { id: item.id, branch: item.branch ?? "main", labels: item.labels ?? [] },
  text: { title: item.title ?? `item ${item.id}`, body: item.body ?? "" },
});

if (verb === "get") {
  if (world.failGet) {
    process.stderr.write(`${world.failGet}\n`);
    process.exit(1);
  }
  const id = (request.key ?? request.url ?? "").split("/").pop();
  const item = world.items.find((candidate) => String(candidate.id) === id);
  if (!item) {
    process.stderr.write(`no item ${id}\n`);
    process.exit(1);
  }
  if (item.gone) {
    answer({ matches: false, why: "it is gone" });
    process.exit(0);
  }
  const why = mismatch(item);
  answer({ event: toEvent(item, "matched"), matches: !why, ...(why ? { why } : {}) });
  process.exit(0);
}

if (cursor === null) {
  const atStart = world.items.filter((item) => !mismatch(item)).map((item) => item.id);
  const events = world.loudFirst ? world.items.map((item) => toEvent(item, "matched")) : [];
  answer({ cursor: { since: world.clock, startedAt: world.clock, atStart, matched: [] }, events, more: Boolean(world.endless) });
  process.exit(0);
}

const atStart = cursor.atStart.filter((id) => {
  const item = world.items.find((candidate) => candidate.id === id);
  return item && !mismatch(item);
});
const matched = [...cursor.matched];
const changed = world.items.filter((item) => item.at > cursor.since).sort((a, b) => a.at - b.at);
const page = world.pageSize ? changed.slice(0, world.pageSize) : changed;
const events = [];
for (const item of page) {
  if (!mismatch(item)) {
    if (atStart.includes(item.id)) continue;
    if (matched.includes(item.id)) events.push(toEvent(item, "updated"));
    else if (!watch.new || item.created > cursor.startedAt) {
      matched.push(item.id);
      events.push(toEvent(item, "matched"));
    }
  }
}
if (world.badEvent) events.push({ id: "bad id with spaces", key: "world/item/bad", kind: "matched", at: "now" });
const since = page.length ? page[page.length - 1].at : cursor.since;
answer({
  cursor: world.nullCursor ? null : { ...cursor, since, atStart, matched },
  events,
  more: Boolean(world.endless) || page.length < changed.length,
  ...(world.next ? { next: world.next } : {}),
  ...(world.gap ? { gap: world.gap } : {}),
});
