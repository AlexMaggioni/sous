import assert from "node:assert/strict";
import { test } from "node:test";
import { name } from "../src/index.js";

test("the clickup connector package gives its name", () => {
  assert.equal(name, "clickup");
});
