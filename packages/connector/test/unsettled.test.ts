// A verb whose promise never settles must still answer with an error and exit 1 (design 6.1).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";
import { runFixture } from "./helpers/program.js";

test("a poll whose promise never settles writes an error that names the verb, and exits with 1", () => {
  const { code, stdout, stderr } = runFixture("unsettled.mjs", "poll", { settings: {}, cursor: null });
  assert.equal(code, 1, `stdout: ${stdout}\nstderr: ${stderr}`);
  const answer = JSON.parse(stdout);
  assert.deepEqual(answer, { error: "The connector's poll ended without an answer." });
  // The runner then reads an error, never a poll answer.
  assert.notDeepEqual(checkAnswer("poll", answer), []);
});
