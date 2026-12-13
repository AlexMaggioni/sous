// Every sentence a connector call fails with gives each value of `mask` as ***: the connector's
// own error answer and the problems checkAnswer finds in a wrong answer, as well as stderr.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";

const entry = fileURLToPath(new URL("./fixtures/echo-secret.mjs", import.meta.url));
const SECRET = "sekret-123";
const base = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C", SECRET };
const poll = { settings: {}, cursor: null };

/** The message of the error a call fails with. */
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail("the call answered, and it should have failed");
}

test("a connector's error answer reaches the sentence with each masked value as ***", async () => {
  const message = await failure(callConnector({ entry, name: "echo", verb: "poll", request: poll, env: { ...base, MODE: "error" }, mask: [SECRET] }));
  assert.equal(message, "The connector echo failed its poll: The service refused ***.");
});

test("a problem checkAnswer finds reaches the sentence with each masked value as ***", async () => {
  const message = await failure(callConnector({ entry, name: "echo", verb: "poll", request: poll, env: { ...base, MODE: "wrong" }, mask: [SECRET] }));
  assert.match(message, /^The connector echo gave a wrong answer to its poll\. Delivery 1: the delivery's at must be an ISO time/);
  assert.ok(!message.includes(SECRET), message);
  assert.ok(message.includes('"***"'), message);
});
