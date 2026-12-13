// A connector that writes more on stdout than sous reads. The call stops reading at the cap, kills
// the connector, and fails with a sentence, so a huge stdout never reaches the server's memory.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}.mjs`, import.meta.url));
const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };
const poll = { settings: {}, cursor: null };

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  assert.fail("the call answered, and it should have failed");
}

test("a connector that writes past the stdout cap and exits with 0 fails with a sentence", { timeout: 30_000 }, async () => {
  const message = await failure(callConnector({ entry: fixture("big-stdout"), name: "talker", verb: "poll", request: poll, env }));
  assert.match(message, /^The connector talker wrote more than 8 MB on stdout for its poll, so sous stopped it\.$/);
});

test("a connector that writes past the stdout cap and stays alive is stopped well before the limit", { timeout: 30_000 }, async () => {
  const started = Date.now();
  const message = await failure(
    callConnector({ entry: fixture("big-stdout"), name: "talker", verb: "poll", request: poll, env: { ...env, STAY: "1" }, timeoutMs: 20_000 }),
  );
  assert.match(message, /^The connector talker wrote more than 8 MB on stdout for its poll, so sous stopped it\.$/);
  assert.ok(Date.now() - started < 10_000, `the call took ${Date.now() - started} ms`);
});
