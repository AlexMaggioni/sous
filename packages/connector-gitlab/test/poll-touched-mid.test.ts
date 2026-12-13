// 150 issues labeled within 6 seconds, as a bulk edit does, more than a page of the issue list.
// While the fifth poll reads them, after it gets the first page of the issue list, an issue on that
// page is updated again, as a comment does, which moves it to the end of the list. Every label event
// still comes, each once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues of the bulk edit, more than the 100 of a page. */
const ISSUES = 150;

/** The poll, counted from 0 after the baseline, during which the issue is updated again. */
const TOUCH_POLL = 4;

test("an issue updated again while a poll reads the issue list does not make the poll skip another issue", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const start = Date.parse(time(1000));
    for (let at = 0; at < ISSUES; at += 1) {
      const when = new Date(start + at * 40).toISOString();
      model.issues.push({ ...issueOf(10 + at, 0), updated_at: when, labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, when)]);
    }
    let touched = false;
    let round = 0;
    model.after = (path) => {
      if (round !== TOUCH_POLL || touched || !path.includes("/issues?updated_after=")) return;
      touched = true;
      model.issues.find((issue) => issue.iid === 11)!.updated_at = time(1100);
    };
    const ids: string[] = [];
    let cursor = base.cursor;
    for (; round < 14; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.ok(touched);
    assert.deepEqual(ids.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id)), []);
    assert.deepEqual([...ids].sort(), Array.from({ length: ISSUES }, (_, at) => `label-${5000 + at}`));
  } finally {
    await stand.close();
  }
});
