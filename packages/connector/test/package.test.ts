import assert from "node:assert/strict";
import { test } from "node:test";
import { defineConnector } from "../src/index.js";

test("the connector package gives its helper", () => {
  assert.equal(typeof defineConnector, "function");
});
