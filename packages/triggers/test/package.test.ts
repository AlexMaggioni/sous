import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";

test("the triggers package gives its part's factory", () => {
  assert.equal(typeof triggersPart, "function");
});
