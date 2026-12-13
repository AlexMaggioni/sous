// `when` compares a number or a boolean as its text (triggers design 4.3 and choice 40), so a
// condition holds for a webhook's mapped field, which is text, and a connector's number alike.

import assert from "node:assert/strict";
import { test } from "node:test";
import { failingPath, type Condition } from "../src/filter.js";

/** Whether the condition holds at fields.value for a delivery whose field is `value`. */
const holds = (condition: Condition, value: unknown) => failingPath({ "fields.value": condition }, { fields: { value } }) === undefined;

test("a number holds for the number and for its text", () => {
  assert.ok(holds(3, 3));
  assert.ok(holds(3, "3"));
  assert.ok(!holds(3, "4"));
  assert.ok(!holds(3, "03"), "the texts differ");
});

test("a boolean holds for the boolean and for its text", () => {
  assert.ok(holds(false, false));
  assert.ok(holds(false, "false"));
  assert.ok(!holds(false, "true"));
});

test("text holds for a number or a boolean that reads as it", () => {
  assert.ok(holds("3", 3));
  assert.ok(holds("true", true));
});

test("a list and contains compare as text too", () => {
  assert.ok(holds([1, 3], "3"));
  assert.ok(holds({ contains: 3 }, ["1", "3"]));
});

test("a missing value, null, a list or an object equals nothing", () => {
  assert.ok(!holds("null", null));
  assert.ok(!holds("", undefined));
  assert.ok(!holds("3", ["3"]));
  assert.ok(!holds("[object Object]", {}));
});
