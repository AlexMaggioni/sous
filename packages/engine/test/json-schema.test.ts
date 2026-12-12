// The check of a JSON output against its schema (design 7.4): each keyword sous checks passes a file
// that keeps it and names the place in the file that breaks it, one sentence per error. A file that
// does not parse gets one sentence.

import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonProblems } from "../src/json-schema.js";

/** The problems of `value`, written as JSON, against `schema`. */
const problems = (value: unknown, schema: Record<string, unknown>) => jsonProblems(JSON.stringify(value), schema);

test("type: each JSON type, a list of types, an integer, and the place that breaks it", () => {
  assert.deepEqual(problems({}, { type: "object" }), []);
  assert.deepEqual(problems([], { type: "array" }), []);
  assert.deepEqual(problems("a", { type: "string" }), []);
  assert.deepEqual(problems(1.5, { type: "number" }), []);
  assert.deepEqual(problems(2, { type: "integer" }), []);
  assert.deepEqual(problems(true, { type: "boolean" }), []);
  assert.deepEqual(problems(null, { type: "null" }), []);
  assert.deepEqual(problems(null, { type: ["string", "null"] }), []);
  assert.deepEqual(problems([], { type: "object" }), ["The file must be an object, and it is an array."]);
  assert.deepEqual(problems(1.5, { type: "integer" }), ["The file must be an integer, and it is a number."]);
  assert.deepEqual(problems(3, { type: ["string", "null"] }), ["The file must be a string or null, and it is a number."]);
  assert.deepEqual(problems({ ship: "yes" }, { type: "object", properties: { ship: { type: "boolean" } } }), ["`ship` must be a boolean, and it is a string."]);
});

test("properties: each property's schema, at its place, and a property the file lacks is no error", () => {
  const schema = { type: "object", properties: { meta: { type: "object", properties: { owner: { type: "string" } } } } };
  assert.deepEqual(problems({ meta: { owner: "ana" } }, schema), []);
  assert.deepEqual(problems({}, schema), []);
  assert.deepEqual(problems({ meta: { owner: 7 } }, schema), ["`meta.owner` must be a string, and it is a number."]);
});

test("required: each key the file lacks, at its place", () => {
  const schema = { type: "object", required: ["ship", "blockers"], properties: { meta: { type: "object", required: ["owner"] } } };
  assert.deepEqual(problems({ ship: true, blockers: [] }, schema), []);
  assert.deepEqual(problems({ blockers: [] }, schema), ["The file lacks the key `ship`."]);
  assert.deepEqual(problems({ ship: true, blockers: [], meta: {} }, schema), ["`meta` lacks the key `owner`."]);
  assert.deepEqual(problems({}, schema), ["The file lacks the key `ship`.", "The file lacks the key `blockers`."]);
});

test("additionalProperties: false refuses a key the schema does not name, and a schema checks each such value", () => {
  const closed = { type: "object", properties: { ship: { type: "boolean" } }, additionalProperties: false };
  assert.deepEqual(problems({ ship: true }, closed), []);
  assert.deepEqual(problems({ ship: true, extra: 1 }, closed), ["The file has the key `extra`, which the schema does not allow."]);
  const typed = { type: "object", properties: { ship: { type: "boolean" } }, additionalProperties: { type: "string" } };
  assert.deepEqual(problems({ ship: true, note: "fine" }, typed), []);
  assert.deepEqual(problems({ ship: true, note: 3 }, typed), ["`note` must be a string, and it is a number."]);
  assert.deepEqual(problems({ ship: true, note: 3 }, { type: "object", additionalProperties: true }), []);
});

test("items: each item's schema, at its index", () => {
  const schema = { type: "object", properties: { blockers: { type: "array", items: { type: "string" } } } };
  assert.deepEqual(problems({ blockers: ["a", "b"] }, schema), []);
  assert.deepEqual(problems({ blockers: ["a", 2] }, schema), ["`blockers[1]` must be a string, and it is a number."]);
  assert.deepEqual(problems([{ id: 1 }], { type: "array", items: { type: "object", required: ["name"] } }), ["`[0]` lacks the key `name`."]);
});

test("enum: one of the values, compared as JSON", () => {
  const schema = { enum: ["yes", "no", 3, { a: 1 }] };
  assert.deepEqual(problems("no", schema), []);
  assert.deepEqual(problems({ a: 1 }, schema), []);
  assert.deepEqual(problems("maybe", schema), ['The file must be one of "yes", "no", 3 or {"a":1}, and it is "maybe".']);
});

test("const: that one value, compared as JSON", () => {
  assert.deepEqual(problems({ v: 2 }, { properties: { v: { const: 2 } } }), []);
  assert.deepEqual(problems({ v: [1, 2] }, { properties: { v: { const: [1, 2] } } }), []);
  assert.deepEqual(problems({ v: 3 }, { properties: { v: { const: 2 } } }), ["`v` must be 2, and it is 3."]);
});

test("minimum and maximum: the bounds count, for a number only", () => {
  const schema = { properties: { score: { type: "number", minimum: 1, maximum: 10 } } };
  assert.deepEqual(problems({ score: 1 }, schema), []);
  assert.deepEqual(problems({ score: 10 }, schema), []);
  assert.deepEqual(problems({ score: 0 }, schema), ["`score` must be at least 1, and it is 0."]);
  assert.deepEqual(problems({ score: 10.5 }, schema), ["`score` must be at most 10, and it is 10.5."]);
  assert.deepEqual(problems("text", { minimum: 1 }), []);
});

test("minLength and maxLength: characters, for a string only", () => {
  const schema = { properties: { title: { type: "string", minLength: 2, maxLength: 3 } } };
  assert.deepEqual(problems({ title: "ab" }, schema), []);
  assert.deepEqual(problems({ title: "😀😀" }, schema), [], "a character outside the BMP counts once");
  assert.deepEqual(problems({ title: "a" }, schema), ["`title` must have at least 2 characters, and it has 1."]);
  assert.deepEqual(problems({ title: "abcd" }, schema), ["`title` must have at most 3 characters, and it has 4."]);
  assert.deepEqual(problems(5, { minLength: 2 }), []);
});

test("minItems and maxItems: items, for an array only", () => {
  const schema = { properties: { blockers: { type: "array", minItems: 1, maxItems: 2 } } };
  assert.deepEqual(problems({ blockers: ["a"] }, schema), []);
  assert.deepEqual(problems({ blockers: ["a", "b"] }, schema), []);
  assert.deepEqual(problems({ blockers: [] }, schema), ["`blockers` must have at least 1 item, and it has 0."]);
  assert.deepEqual(problems({ blockers: ["a", "b", "c"] }, schema), ["`blockers` must have at most 2 items, and it has 3."]);
  assert.deepEqual(problems("text", { minItems: 1 }), []);
});

test("a value of the wrong type gets that one sentence, and the other errors each get theirs", () => {
  const schema = { type: "object", required: ["ship"], properties: { ship: { type: "boolean" }, tags: { type: "array", maxItems: 1, items: { enum: ["a", "b"] } } } };
  assert.deepEqual(problems({ ship: "no", tags: ["a", "c", "d"] }, schema), [
    "`ship` must be a boolean, and it is a string.",
    "`tags` must have at most 1 item, and it has 3.",
    '`tags[1]` must be one of "a" or "b", and it is "c".',
    '`tags[2]` must be one of "a" or "b", and it is "d".',
  ]);
  assert.deepEqual(problems("text", { type: "object", required: ["ship"] }), ["The file must be an object, and it is a string."]);
});

test("a file that does not parse gets one sentence with the parser's words", () => {
  const [one, ...rest] = jsonProblems("ship: yes", { type: "object" });
  assert.match(one!, /^The file does not parse as JSON\. .+\.$/);
  assert.deepEqual(rest, []);
  assert.equal(jsonProblems("", { type: "object" }).length, 1);
});
