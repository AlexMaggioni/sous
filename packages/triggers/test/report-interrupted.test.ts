// The five minutes of an interrupted run count from the time of its interrupted status event when
// its events give one, and from the first status check that sees it interrupted otherwise.

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { fire, followedRun, iso, open, quiet, recorderFiles, recorderTrigger, runIs, sent, tickAt, until } from "./helpers/reports.js";

test("an interrupted status event four minutes old gives the waiting report a minute later", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "interrupted", { seq: 1, at: iso(-240_000), frame: "", kind: "status", status: "interrupted" } as { seq: number });
    await tickAt(s, 0);
    await until("the status checked", () => followedRun(s, run)?.checked === iso(0));
    await quiet();
    assert.deepEqual(sent(files), [], "no report four minutes in");
    await tickAt(s, 60_000);
    await until("two reports", () => sent(files).length === 2);
    assert.deepEqual(
      sent(files).map((one) => one.status),
      ["started", "waiting"],
    );
    assert.match(sent(files)[1]!.text, /sous resume/);
  } finally {
    await s.close();
  }
});
