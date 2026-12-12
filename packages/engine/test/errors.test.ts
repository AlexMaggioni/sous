// The helpers for the sentences of errors. joined puts a list in words, as the server's and the
// checks' sentences name the commands, the steps or the keys.

import assert from "node:assert/strict";
import { test } from "node:test";
import { joined } from "../src/errors.js";

test("joined puts a list in words, with commas and a last and", () => {
  assert.equal(joined([]), "");
  assert.equal(joined(["a"]), "a");
  assert.equal(joined(["a", "b"]), "a and b");
  assert.equal(joined(["a", "b", "c"]), "a, b and c");
});
