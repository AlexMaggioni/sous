// An error thrown after the answer was written cannot change the answer. Its message and stack go
// to stderr, and the program keeps the exit code of the answer it wrote.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";
import { runFixture } from "./helpers/program.js";

for (const [answer, written, code] of [
  ["deliveries", { deliveries: [], cursor: "1" }, 0],
  ["error", { error: "The poll failed." }, 1],
] as const) {
  test(`an error after a poll answered ${answer} goes to stderr with its stack, and the exit code stays ${code}`, () => {
    const result = runFixture("after-answer.mjs", "poll", { settings: { answer }, cursor: null });
    assert.equal(result.code, code, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
    const got = JSON.parse(result.stdout);
    assert.deepEqual(got, written);
    // The runner reads the answer it would have read with no error after it.
    assert.equal(checkAnswer("poll", got).length === 0, code === 0);
    assert.ok(result.stderr.includes("The cleanup failed after the answer."), result.stderr);
    assert.match(result.stderr, /after-answer\.mjs:\d+/);
  });
}
