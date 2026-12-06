// The avatar picked from an agent's name. The expected values come from running E's own
// pickAvatar, in docs/features/view/mocks/e-graph-chat/app.js, in node.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pickAvatar } from "../src/avatar.js";

/** Each name and the shape and color E's pickAvatar gives it. */
const E: Array<[string, string, string]> = [
  ["implementer", "circle", "sage"],
  ["reviewer", "drop", "teal"],
  ["verifier", "circle", "lavender"],
  ["setup", "blob", "slate"],
  ["writer", "drop", "lavender"],
  ["fixer", "drop", "teal"],
  ["agent", "drop", "lavender"],
  ["triage", "square", "teal"],
  ["planner", "square", "sand"],
  ["a", "drop", "sand"],
  ["", "hex", "sage"],
  ["Zoë", "blob", "slate"],
];

test("pickAvatar gives the shape and color E's pickAvatar gives each name, both marked picked", () => {
  for (const [name, shape, color] of E) {
    assert.deepEqual(pickAvatar(name), { shape, color, picked: { shape: true, color: true } }, `the avatar of ${JSON.stringify(name)}`);
  }
});

test("two calls on the same name give the same avatar", () => {
  for (const name of ["implementer", "billing-reviewer", "x"]) assert.deepEqual(pickAvatar(name), pickAvatar(name));
});
