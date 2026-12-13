// The filter (triggers design 4.3): `when` maps a path of the delivery to a condition, and every
// condition must hold. failingPath gives the first path, in the order of `when`, whose condition
// does not hold, for the delivery log.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "@sous-run/connector";
import { failingPath, type Condition } from "../src/filter.js";

const DELIVERY: Delivery = {
  id: "d-1",
  source: "tracker",
  kind: "labeled",
  item: "tracker:12",
  actor: { name: "ada", bot: false },
  title: "Fix the login page",
  at: "2026-12-13T10:00:00Z",
  labels: ["sous", "bug"],
  fields: { label: "sous", count: 3, done: false, none: null },
  raw: { environment: "production", tags: ["a", "b"] },
};

/** Whether one condition holds at one path. */
const holds = (path: string, condition: Condition) => failingPath({ [path]: condition }, DELIVERY) === undefined;

test("text, a number or a boolean holds when the value equals it", () => {
  assert.ok(holds("kind", "labeled"));
  assert.ok(!holds("kind", "opened"));
  assert.ok(holds("fields.count", 3));
  assert.ok(!holds("fields.count", 4));
  assert.ok(holds("actor.bot", false));
  assert.ok(!holds("actor.bot", true));
  assert.ok(holds("raw.environment", "production"));
  assert.ok(!holds("raw.missing", "production"), "a missing value equals nothing");
});

test("a list holds when the value equals one of them", () => {
  assert.ok(holds("kind", ["opened", "labeled"]));
  assert.ok(!holds("kind", ["opened", "closed"]));
  assert.ok(holds("fields.count", [1, 3]));
});

test("contains holds for a list that has it, or a text that has it in it", () => {
  assert.ok(holds("labels", { contains: "sous" }));
  assert.ok(!holds("labels", { contains: "sou" }), "a list item must equal it");
  assert.ok(holds("title", { contains: "login" }));
  assert.ok(!holds("title", { contains: "logout" }));
  assert.ok(!holds("raw.missing", { contains: "a" }));
});

test("starts holds for a text that starts with it", () => {
  assert.ok(holds("item", { starts: "tracker:" }));
  assert.ok(!holds("item", { starts: "github:" }));
  assert.ok(!holds("labels", { starts: "sous" }), "a list is not text");
});

test("matches holds for a text the regular expression matches", () => {
  assert.ok(holds("title", { matches: "^Fix .* page$" }));
  assert.ok(!holds("title", { matches: "^Add" }));
  assert.ok(!holds("fields.count", { matches: "3" }), "a number is not text");
});

test("exists holds when the path has a value, and exists false when it has none", () => {
  assert.ok(holds("item", { exists: true }));
  assert.ok(!holds("body", { exists: true }));
  assert.ok(!holds("fields.none", { exists: true }), "null is no value");
  assert.ok(holds("body", { exists: false }));
  assert.ok(!holds("item", { exists: false }));
});

test("not holds when its condition does not", () => {
  assert.ok(holds("kind", { not: "opened" }));
  assert.ok(!holds("kind", { not: "labeled" }));
  assert.ok(holds("labels", { not: { contains: "wontfix" } }));
  assert.ok(!holds("labels", { not: { contains: "bug" } }));
});

test("every condition must hold, and the first that fails names its path", () => {
  assert.equal(failingPath(undefined, DELIVERY), undefined, "no when matches every delivery");
  assert.equal(failingPath({ kind: "labeled", "fields.label": "sous", labels: { contains: "bug" } }, DELIVERY), undefined);
  assert.equal(failingPath({ kind: "labeled", "fields.label": "other", "raw.environment": "staging" }, DELIVERY), "fields.label");
  assert.equal(failingPath({ "raw.environment": "staging", kind: "opened" }, DELIVERY), "raw.environment");
});
