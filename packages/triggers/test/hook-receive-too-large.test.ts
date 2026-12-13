// A body over 1 MB to a connector trigger without poll (triggers design 4.2): the server hands it
// to the hook with no body and `tooLarge`. The trigger answers 413 with only its outcome and logs
// refused, as a webhook trigger does, and its connector never runs.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";
import { tempFolder } from "./helpers/stand-in.js";

const RECEIVER = fileURLToPath(new URL("./fixtures/receiver", import.meta.url));

test("a body over 1 MB to a receiving connector trigger answers 413, logs refused and starts no connector", async () => {
  const dir = tempFolder();
  const file = `triggers:
  hooked:
    connector: ${JSON.stringify(RECEIVER)}
    settings: ${JSON.stringify({ dir, mode: "accept" })}
    secrets: [RECEIVER_SECRET]
    workflow: build
`;
  const s = await setup(triggersPart, file, new Date("2027-01-04T10:00:00.000Z"));
  try {
    await s.secrets("RECEIVER_SECRET=receiver-secret-1\n");
    await s.call("POST", ["on"], { body: { project: s.project, names: ["hooked"] } });
    const answer = await s.hook([s.hash, "hooked"], { tooLarge: true });
    assert.deepEqual(answer, { status: 413, json: { outcome: "refused" } });
    const lines = await s.log();
    assert.deepEqual(
      lines.map((line) => [line.outcome, line.trigger, line.delivery, line.why]),
      [["refused", "hooked", undefined, "The body is over 1 MB, the most a webhook may send."]],
    );
    const calls = await readFile(join(dir, "calls.log"), "utf8").catch(() => "");
    assert.equal(calls, "", "the connector never ran");
    assert.equal(s.engine.starts.length, 0);
  } finally {
    await s.close();
  }
});
