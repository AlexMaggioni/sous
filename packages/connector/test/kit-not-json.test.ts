// A program that exits with 0 and writes a JSON answer with a character JSON does not allow before
// it, such as a byte order mark, fails with a sentence that names the character. It does not get
// the sentence of a program that exited with another code.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { caseOf, fixture, recordingsOf } from "./helpers/kit.js";

test("a JSON answer after a byte order mark fails with the character, not with an exit code", async () => {
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings: { mode: "bom" }, secrets: { TRACKER_TOKEN: "t" }, cursor: null, exchanges: [], expect: { deliveries: [] } },
  });
  const report = await runKit({ folder: fixture("misbehave"), recordings, timeoutMs: 20_000 });
  const sentences = caseOf(report, "01-poll.json").sentences;
  const sentence =
    "01-poll.json, checks 2 and 4: The connector's poll wrote a JSON answer with U+FEFF before it, which JSON does not allow. " +
    "A program writes one JSON value on stdout, with nothing else but spaces and new lines.";
  assert.ok(sentences.includes(sentence), JSON.stringify(sentences, null, 2));
});
