// A connector for the report tests (triggers design 7). Each report it is sent goes as one JSON line
// into the file settings.record, with the token it got, before it answers. While the file
// settings.hold exists, it waits before it answers. While the file settings.fail exists, it fails
// with a sentence that holds its token, so a test sees that sous hides the secret's value.

import { appendFileSync, existsSync } from "node:fs";
import { defineConnector } from "@sous-run/connector";

/** Resolves once the file at `path` is gone. */
async function whileExists(path) {
  while (path && existsSync(path)) await new Promise((done) => setTimeout(done, 20));
}

defineConnector({
  name: "recorder",
  version: "1.0.0",
  secrets: { report: ["RECORDER_TOKEN"] },

  async report({ secrets, ...sent }) {
    const token = secrets.RECORDER_TOKEN;
    const failing = typeof sent.settings.fail === "string" && existsSync(sent.settings.fail);
    appendFileSync(sent.settings.record, `${JSON.stringify({ ...sent, token, failed: failing })}\n`);
    await whileExists(sent.settings.hold);
    if (failing) throw new Error(`The service refused the token ${token}.`);
  },
});
