// A done report's link and results come from the run's results as GET /runs/<id> gives them
// (design 8.5): a list of { name, value }, where a result no entry saved has no value.

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { dropped, fire, open, recorderFiles, recorderTrigger, runIs, sent, status, tickAt, until } from "./helpers/reports.js";

test("a done report takes its results from the run's list, and leaves out a result with no value", async () => {
  const files = recorderFiles();
  const named = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files), recorderTrigger("named", named, "report: { to: source, link: pr_url }")]);
  try {
    const results = [{ name: "link", value: "https://tracker.example/pr/7" }, { name: "pr_url" }, { name: "notes", value: "All green." }];
    const first = await fire(s, "ticket", "d-1");
    const second = await fire(s, "named", "d-2");
    for (const run of [first, second]) {
      s.engine.results.set(run, results);
      runIs(s, run, "done", status(1, "done"));
    }
    await tickAt(s, 0);
    await until("both done reports", () => sent(files).length === 2 && sent(named).length === 2);
    await dropped(s, first);
    await dropped(s, second);
    const [, done] = sent(files);
    assert.equal(done!.link, "https://tracker.example/pr/7");
    assert.deepEqual(done!.results, { link: "https://tracker.example/pr/7", notes: "All green." });
    const [, unnamed] = sent(named);
    assert.equal(unnamed!.link, undefined, "the link names a result with no value");
    assert.deepEqual(unnamed!.results, { link: "https://tracker.example/pr/7", notes: "All green." });
  } finally {
    await s.close();
  }
});
