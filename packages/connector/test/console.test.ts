// Every method of console writes to stderr, so stdout holds the answer alone.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";
import { runFixture } from "./helpers/program.js";

test("a poll that writes with every method of console leaves its answer alone on stdout", () => {
  const { code, stdout, stderr } = runFixture("noisy.mjs", "poll", { settings: {}, cursor: null });
  assert.equal(code, 0, stderr);
  const answer = JSON.parse(stdout);
  assert.deepEqual(answer, { deliveries: [], cursor: "1" });
  assert.deepEqual(checkAnswer("poll", answer), []);
  for (const line of ["log line", "info line", "debug line", "table", "dir", "dirxml line", "group line", "count line", "time line"]) {
    assert.ok(stderr.includes(line), `stderr lacks ${line}:\n${stderr}`);
  }
});
