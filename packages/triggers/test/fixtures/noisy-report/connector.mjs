// A connector for the report tests whose report fails with no error answer. It writes the text of
// settings.stderr on stderr, with {token} as its token, then exits with 1.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "noisy-report",
  version: "1.0.0",
  secrets: { report: ["RECORDER_TOKEN"] },

  async report({ secrets, settings }) {
    const text = String(settings.stderr).replace("{token}", secrets.RECORDER_TOKEN);
    await new Promise((done) => process.stderr.write(text, done));
    process.exit(1);
  },
});
