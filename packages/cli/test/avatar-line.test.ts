// readAvatar: the avatar an agent file's avatar line gives. A missing line or key is picked from
// the agent's name, and a wrong value is a problem whose key is picked too.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pickAvatar, readAvatar } from "../src/avatar.js";

const COLORS = "sage, lavender, teal, rose, olive, sand, slate, stone";
const SHAPES = "circle, square, hex, blob, drop";

test("a missing line gives the pick from the name, both keys picked, and no problem", () => {
  assert.deepEqual(readAvatar(undefined, "reviewer"), { avatar: pickAvatar("reviewer") });
});

test("a line with a good shape and color gives that avatar with nothing picked, stone included", () => {
  assert.deepEqual(readAvatar({ shape: "hex", color: "rose" }, "reviewer"), { avatar: { shape: "hex", color: "rose", picked: { shape: false, color: false } } });
  assert.deepEqual(readAvatar({ shape: "drop", color: "stone" }, "setup"), { avatar: { shape: "drop", color: "stone", picked: { shape: false, color: false } } });
});

test("a missing key is picked from the name, with no problem", () => {
  const picked = pickAvatar("planner");
  assert.deepEqual(readAvatar({ shape: "blob" }, "planner"), { avatar: { shape: "blob", color: picked.color, picked: { shape: false, color: true } } });
  assert.deepEqual(readAvatar({ color: "teal" }, "planner"), { avatar: { shape: picked.shape, color: "teal", picked: { shape: true, color: false } } });
});

test("a key with a wrong value is picked from the name and gives a problem that names the value and the list", () => {
  const picked = pickAvatar("writer");
  assert.deepEqual(readAvatar({ shape: "square", color: "pink" }, "writer"), {
    avatar: { shape: "square", color: picked.color, picked: { shape: false, color: true } },
    problem: `avatar color "pink" is not one of ${COLORS}.`,
  });
  assert.deepEqual(readAvatar({ shape: "star", color: "sage" }, "writer"), {
    avatar: { shape: picked.shape, color: "sage", picked: { shape: true, color: false } },
    problem: `avatar shape "star" is not one of ${SHAPES}.`,
  });
});

test("a value that is no object gives a problem and both keys picked", () => {
  for (const value of ["red", 3, ["hex", "rose"]]) {
    assert.deepEqual(readAvatar(value, "fixer"), { avatar: pickAvatar("fixer"), problem: "avatar must be { shape, color }." }, `the value ${JSON.stringify(value)}`);
  }
});
