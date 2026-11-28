// A fake source for the cli tests. It reads a board from the JSON file named in watch.file:
// { items: [{ id, open, label, title, author, trust }] }. An item matches when it is open and, when watch.label
// is set, has that label. The first poll remembers what matches then, and each later poll gives
// a matched event for an item that starts to match.

import { readFileSync, writeFileSync } from "node:fs";

const request = JSON.parse(readFileSync(0, "utf8"));
const { verb, watch = {}, cursor } = request;
const answer = (value) => writeFileSync(process.env.SOUS_RESULT, JSON.stringify(value));

if (verb === "describe") {
  answer({ kinds: ["matched"], starts: ["matched"], watch: { file: "the board file", label: "the label an item must have" } });
  process.exit(0);
}

const board = JSON.parse(readFileSync(watch.file, "utf8"));
if (board.fail) {
  process.stderr.write(`${board.fail}\n`);
  process.exit(1);
}
const matches = (item) => item.open !== false && (!watch.label || item.label === watch.label);
const toEvent = (item) => ({
  id: `board-${item.id}-${item.label ?? "none"}-${item.open !== false}`,
  key: `board/item/${item.id}`,
  kind: "matched",
  at: "2026-11-26T10:00:00Z",
  url: `https://board.test/items/${item.id}`,
  actor: { name: item.author ?? "me", trust: item.trust ?? "self" },
  item: { id: item.id },
  text: { title: item.title ?? `item ${item.id}` },
});

if (verb === "get") {
  const id = (request.key ?? request.url ?? "").split("/").pop();
  const item = board.items.find((candidate) => String(candidate.id) === id);
  if (!item) {
    process.stderr.write(`no item ${id}\n`);
    process.exit(1);
  }
  answer({ event: toEvent(item), matches: matches(item), ...(matches(item) ? {} : { why: "closed or without the label" }) });
  process.exit(0);
}

const now = board.items.filter(matches).map((item) => item.id);
if (cursor === null) {
  answer({ cursor: { seen: now }, events: [], more: false });
  process.exit(0);
}
const fresh = board.items.filter((item) => matches(item) && !cursor.seen.includes(item.id));
answer({ cursor: { seen: now }, events: fresh.map(toEvent), more: false });
