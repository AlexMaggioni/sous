// A reports.json that does not read gives one error line in the log, and the part goes on: its
// tick, its fires and the reports of the runs started after.

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { dropped, fire, followedRun, open, recorderFiles, recorderTrigger, runIs, sent, status, tickAt, until } from "./helpers/reports.js";

test("a damaged reports.json gives one error line, and the part still starts and follows runs", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    mkdirSync(join(s.home, "triggers"), { recursive: true });
    writeFileSync(join(s.home, "triggers", "reports.json"), '{ "runs": [ { "run": "run-');
    await tickAt(s, 0);
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 3000);
    await until("the run followed or done", () => sent(files).length === 2 || followedRun(s, run));
    await until("two reports", () => sent(files).length === 2);
    await dropped(s, run);
    await tickAt(s, 6000);
    const errors = (await s.log()).filter((line) => line.outcome === "error");
    assert.equal(errors.length, 1, JSON.stringify(errors));
    assert.match(String(errors[0]!.why), /reports\.json/);
    assert.deepEqual(
      sent(files).map((one) => one.status),
      ["started", "done"],
    );
  } finally {
    await s.close();
  }
});
