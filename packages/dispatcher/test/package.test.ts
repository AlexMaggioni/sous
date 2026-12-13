import assert from "node:assert/strict";
import { test } from "node:test";
import { createDispatcher } from "../src/index.js";

test("the dispatcher package gives its factory", () => {
  assert.equal(typeof createDispatcher, "function");
});
