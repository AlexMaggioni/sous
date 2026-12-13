// A report that fails with no error answer logs the end of the connector's stderr. A secret value
// there reaches the log and reports.json as ***, even when the cut at the end's first character
// falls inside it: no part of the value is kept.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { triggersPart } from "../src/index.js";
import { fire, open, runIs, status, tickAt, TOKEN, until } from "./helpers/reports.js";

const NOISY = fileURLToPath(new URL("fixtures/noisy-report", import.meta.url));

/** How much of the end of stderr a failure keeps, as the runner's docstring gives it: 2 KB. */
const TAIL = 2048;

/** Each part of the token of 4 characters or more that `text` holds. */
function tokenParts(text: string): string[] {
  const found: string[] = [];
  for (let size = 4; size <= TOKEN.length; size += 1) {
    for (let start = 0; start + size <= TOKEN.length; start += 1) {
      const piece = TOKEN.slice(start, start + size);
      if (text.includes(piece)) found.push(piece);
    }
  }
  return found;
}

test("a secret across the cut of a failed report's stderr reaches no log line and no reports.json", async () => {
  // The kept end starts after the token's first 2 characters.
  const after = "y".repeat(TAIL - (TOKEN.length - 2));
  const trigger = [
    "  ticket:",
    `    connector: ${NOISY}`,
    `    settings: { stderr: "${"x".repeat(5000)}{token}${after}" }`,
    "    secrets: [RECORDER_TOKEN]",
    "    workflow: w",
  ].join("\n");
  const s = await open(triggersPart, [trigger]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 0);
    const failed = await until("an error line", async () => (await s.log()).find((line) => line.outcome === "error"));
    const why = String(failed.why);
    assert.match(why, /exited with code 1 on its report, with no error answer\. Its stderr ends with: /);
    assert.ok(why.includes(after), "the log keeps the end of stderr");
    const tail = why.slice(why.indexOf("Its stderr ends with: "));
    assert.deepEqual(tokenParts(tail), [], `the log holds a part of the token: ${tail.slice(0, 80)}`);
    const kept = readFileSync(join(s.home, "triggers", "reports.json"), "utf8");
    assert.deepEqual(tokenParts(kept), [], "reports.json holds a part of the token");
  } finally {
    await s.close();
  }
});
