// A connector that exits with 0 and writes a JSON answer after a byte order mark wrote no one JSON
// value, and fails with the sentence that says so (design 6.1).

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { callConnector } from "../src/runner.js";

const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: process.env.TMPDIR ?? "", LANG: "C" };

test("a JSON answer after a byte order mark fails as stdout that is not one JSON value", async () => {
  const entry = fileURLToPath(new URL("./fixtures/bom.mjs", import.meta.url));
  await assert.rejects(callConnector({ entry, name: "marked", verb: "poll", request: { settings: {}, cursor: null }, env }), (error: Error) => {
    assert.equal(error.message, "The connector marked answered its poll with stdout that is not one JSON value.");
    return true;
  });
});
