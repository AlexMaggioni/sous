// The stderr tail keeps a character whole when its bytes arrive in two pieces.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";

const entry = fileURLToPath(new URL("./fixtures/split-stderr.mjs", import.meta.url));
const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };

test("a character split across two stderr chunks stays whole in the failure", async () => {
  let message = "";
  try {
    await callConnector({ entry, name: "splitter", verb: "poll", request: { settings: {}, cursor: null }, env });
  } catch (error) {
    message = (error as Error).message;
  }
  assert.equal(message, "The connector splitter exited with code 2 on its poll, with no error answer. Its stderr ends with: café");
});
