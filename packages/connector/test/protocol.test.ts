import assert from "node:assert/strict";
import { test } from "node:test";
import { KINDS, VERBS, checkAnswer, checkDelivery } from "../src/index.js";

/** A delivery with every key of design 4.1. */
const full = {
  id: "42",
  source: "github",
  kind: "labeled",
  item: "github:acme/app#3",
  actor: { name: "ana", bot: false },
  title: "Fix the login page",
  body: "It fails on Safari.",
  link: "https://example.com/acme/app/issues/3",
  at: "2026-12-13T10:00:00Z",
  labels: ["sous", "bug"],
  fields: { label: "sous", count: 2, open: true, state: null },
  raw: { event: "labeled" },
};

/** A delivery with only the keys 4.1 requires. */
const minimal = { id: "1", source: "clock", kind: "tick", at: "2026-12-13T10:00:00.000+02:00", raw: null };

/** One problem in a delivery: the change, and a word its sentence must name. */
const cases: { what: string; change: Record<string, unknown>; names: string }[] = [
  { what: "a missing id", change: { id: undefined }, names: "id" },
  { what: "an empty id", change: { id: "" }, names: "id" },
  { what: "an id that is a number", change: { id: 42 }, names: "id" },
  { what: "a missing source", change: { source: undefined }, names: "source" },
  { what: "an empty source", change: { source: "" }, names: "source" },
  { what: "a missing kind", change: { kind: undefined }, names: "kind" },
  { what: "a kind that is not text", change: { kind: ["labeled"] }, names: "kind" },
  { what: "an item that is not text", change: { item: 3 }, names: "item" },
  { what: "an item that is null", change: { item: null }, names: "item" },
  { what: "an actor that is text", change: { actor: "ana" }, names: "actor" },
  { what: "an actor with no name", change: { actor: { bot: false } }, names: "actor" },
  { what: "an actor whose bot is text", change: { actor: { name: "ana", bot: "true" } }, names: "actor" },
  { what: "a title that is not text", change: { title: 1 }, names: "title" },
  { what: "a body that is not text", change: { body: { text: "x" } }, names: "body" },
  { what: "a link that is not text", change: { link: false }, names: "link" },
  { what: "a missing at", change: { at: undefined }, names: "at" },
  { what: "an at that is no ISO time", change: { at: "yesterday" }, names: "at" },
  { what: "an at that is a date alone", change: { at: "2026-12-13" }, names: "at" },
  { what: "an at that is a number", change: { at: 1765620000000 }, names: "at" },
  { what: "an at that is no real day", change: { at: "2026-02-31T10:00:00Z" }, names: "at" },
  { what: "labels that are text", change: { labels: "sous,bug" }, names: "labels" },
  { what: "labels with a number", change: { labels: ["sous", 2] }, names: "labels" },
  { what: "fields that are a list", change: { fields: ["sous"] }, names: "fields" },
  { what: "a field whose value is a list", change: { fields: { label: ["sous"] } }, names: "label" },
  { what: "a missing raw", change: { raw: undefined }, names: "raw" },
  { what: "a key 4.1 lacks", change: { label: "sous" }, names: "label" },
];

/** The delivery with the change made, where undefined removes the key. */
function changed(base: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base, ...change };
  for (const [key, value] of Object.entries(change)) if (value === undefined) delete out[key];
  return out;
}

test("checkDelivery finds no problem in a delivery with every key, or with only the required ones", () => {
  assert.deepEqual(checkDelivery(full), []);
  assert.deepEqual(checkDelivery(minimal), []);
});

test("checkDelivery refuses a value that is not an object", () => {
  for (const value of [null, "delivery", 3, ["id"]]) {
    const problems = checkDelivery(value);
    assert.equal(problems.length, 1, JSON.stringify(value));
    assert.match(problems[0], /object/);
  }
});

for (const { what, change, names } of cases) {
  test(`checkDelivery refuses ${what} with one sentence that names it`, () => {
    const problems = checkDelivery(changed(full, change));
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0].includes(names), problems[0]);
    assert.match(problems[0], /^[A-Z].*\.$/);
  });
}

test("checkDelivery gives a sentence for each problem", () => {
  const problems = checkDelivery({ id: "", kind: 1, at: "now", raw: {} });
  assert.equal(problems.length, 4, problems.join("\n"));
});

test("the verbs and the shared kinds have their names", () => {
  assert.deepEqual([...VERBS], ["describe", "poll", "receive", "report"]);
  assert.deepEqual([...KINDS], ["opened", "labeled", "unlabeled", "commented", "assigned", "unassigned", "closed", "reopened", "updated"]);
});

test("checkAnswer takes a good describe answer and refuses a bad one", () => {
  assert.deepEqual(checkAnswer("describe", { name: "github", version: "1.0.0", verbs: ["poll", "report"], secrets: ["GITHUB_TOKEN"] }), []);
  assert.deepEqual(checkAnswer("describe", { name: "github", version: "1.0.0", verbs: [], secrets: [] }), []);
  for (const bad of [
    { version: "1.0.0", verbs: [], secrets: [] },
    { name: "github", version: "", verbs: [], secrets: [] },
    { name: "github", version: "1.0.0", verbs: ["fetch"], secrets: [] },
    { name: "github", version: "1.0.0", verbs: ["describe"], secrets: [] },
    { name: "github", version: "1.0.0", verbs: [], secrets: "GITHUB_TOKEN" },
    { name: "github", version: "1.0.0", verbs: [] },
  ]) {
    assert.ok(checkAnswer("describe", bad).length > 0, JSON.stringify(bad));
  }
});

test("checkAnswer takes a good poll answer and refuses a bad one", () => {
  assert.deepEqual(checkAnswer("poll", { deliveries: [full, minimal], cursor: "7" }), []);
  assert.deepEqual(checkAnswer("poll", { deliveries: [], cursor: "" }), []);
  assert.ok(checkAnswer("poll", { deliveries: [] }).length > 0);
  assert.ok(checkAnswer("poll", { deliveries: [], cursor: 7 }).length > 0);
  assert.ok(checkAnswer("poll", { cursor: "7" }).length > 0);
  assert.ok(checkAnswer("poll", { deliveries: [], cursor: "7", next: "8" }).length > 0);
  assert.ok(checkAnswer("poll", "nothing").length > 0);
});

test("checkAnswer names the place of a bad delivery in a poll answer", () => {
  const problems = checkAnswer("poll", { deliveries: [full, { ...minimal, id: "" }], cursor: "7" });
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0], /^Delivery 2\b/);
  assert.ok(problems[0].includes("id"), problems[0]);
});

test("checkAnswer takes a good receive answer and refuses a bad one", () => {
  assert.deepEqual(checkAnswer("receive", { accept: true, deliveries: [full] }), []);
  assert.deepEqual(checkAnswer("receive", { accept: false, why: "The signature does not match." }), []);
  assert.ok(checkAnswer("receive", { accept: true }).length > 0);
  assert.ok(checkAnswer("receive", { accept: false }).length > 0);
  assert.ok(checkAnswer("receive", { accept: "yes", deliveries: [] }).length > 0);
  assert.ok(checkAnswer("receive", { deliveries: [] }).length > 0);
  assert.match(checkAnswer("receive", { accept: true, deliveries: [{ ...minimal, at: "soon" }] })[0], /^Delivery 1\b/);
});

test("checkAnswer takes a good report answer and refuses a bad one", () => {
  assert.deepEqual(checkAnswer("report", { ok: true }), []);
  assert.ok(checkAnswer("report", { ok: false }).length > 0);
  assert.ok(checkAnswer("report", {}).length > 0);
});

test("checkAnswer refuses a verb the protocol lacks", () => {
  const problems = checkAnswer("fetch", { ok: true });
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes("fetch"), problems[0]);
});
