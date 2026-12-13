// An answer whose deliveries repeat an id is wrong: an id is unique within a trigger (design 4.1).

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";

const delivery = (id: string) => ({ id, source: "tracker", kind: "opened", at: "2026-12-13T10:00:00Z", raw: null });

test("checkAnswer refuses a poll answer whose deliveries repeat an id, and names it", () => {
  assert.deepEqual(checkAnswer("poll", { deliveries: [delivery("1"), delivery("2"), delivery("1")], cursor: "2" }), [
    'Delivery 3: the id "1" is the id of delivery 1 too. Each delivery of an answer has its own id.',
  ]);
});

test("checkAnswer refuses a receive answer whose deliveries repeat an id", () => {
  assert.deepEqual(checkAnswer("receive", { accept: true, deliveries: [delivery("7"), delivery("7")] }), [
    'Delivery 2: the id "7" is the id of delivery 1 too. Each delivery of an answer has its own id.',
  ]);
});
