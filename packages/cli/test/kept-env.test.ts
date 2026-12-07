// keptEnv copies the named variables of this process's environment that are set and not empty,
// for the service's file.

import assert from "node:assert/strict";
import { test } from "node:test";
import { keptEnv } from "../src/home.js";

test("keptEnv keeps the named variables that are set, and leaves out the unset and the empty", (t) => {
  const names = ["SOUS_TEST_KEPT_A", "SOUS_TEST_KEPT_EMPTY", "SOUS_TEST_KEPT_UNSET", "SOUS_TEST_KEPT_B"];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });
  process.env.SOUS_TEST_KEPT_A = "/a path";
  process.env.SOUS_TEST_KEPT_EMPTY = "";
  delete process.env.SOUS_TEST_KEPT_UNSET;
  process.env.SOUS_TEST_KEPT_B = "b";
  process.env.SOUS_TEST_KEPT_OTHER = "not named";
  t.after(() => delete process.env.SOUS_TEST_KEPT_OTHER);

  assert.deepEqual(keptEnv(names), { SOUS_TEST_KEPT_A: "/a path", SOUS_TEST_KEPT_B: "b" });
  assert.deepEqual(Object.keys(keptEnv(names)), ["SOUS_TEST_KEPT_A", "SOUS_TEST_KEPT_B"], "in the order of the names");
  assert.deepEqual(keptEnv([]), {});
});
