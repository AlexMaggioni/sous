// A connector stopped by a signal fails with the signal and the end of its stderr (design 6.1).

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";

const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };

test("a connector stopped by a signal fails with the signal and the end of its stderr", async () => {
  const entry = fileURLToPath(new URL("./fixtures/signal.mjs", import.meta.url));
  await assert.rejects(
    callConnector({ entry, name: "killer", verb: "poll", request: { settings: {}, cursor: null }, env }),
    (error: Error) => {
      assert.equal(error.message, "The connector killer was stopped by SIGKILL on its poll, with no error answer. Its stderr ends with: dying now");
      return true;
    },
  );
});
