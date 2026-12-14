// An error thrown after the verb returned, from a timer or a rejection nobody handles, is still
// the program's error answer, with exit code 1.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";
import { runFixture } from "./helpers/program.js";

for (const [how, sentence] of [
  ["timer", "The timer failed."],
  ["rejection", "The rejection was not handled."],
]) {
  test(`an error from a ${how} after poll returned writes its sentence, and exits with 1`, () => {
    const { code, stdout, stderr } = runFixture("thrown-later.mjs", "poll", { settings: { how }, cursor: null });
    assert.equal(code, 1, `stdout: ${stdout}\nstderr: ${stderr}`);
    const answer = JSON.parse(stdout);
    assert.deepEqual(answer, { error: sentence });
    assert.notDeepEqual(checkAnswer("poll", answer), []);
  });
}
