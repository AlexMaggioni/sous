// While every poll finds more updated issues than it reads, the cursor's list of label events it
// gave keeps only those the next poll can read again, so it does not grow without end.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("the cursor's seen list stays small while each poll finds more than 40 updated issues", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const ids: string[] = [];
    let cursor = base.cursor;
    let added = 0;
    const sizes: number[] = [];
    for (let round = 0; round < 12; round += 1) {
      for (let at = 0; at < 45; at += 1, added += 1) {
        model.issues.push(issueOf(10 + added, 1000 + 60 * added));
        model.labels.set(10 + added, [labelAdded(20_000 + added, time(1000 + 60 * added))]);
      }
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
      sizes.push((JSON.parse(cursor) as { seen: unknown[] }).seen.length);
    }
    assert.ok(Math.max(...sizes) <= 10, `seen grew to ${sizes.join(", ")}`);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(ids, Array.from({ length: ids.length }, (_, at) => `label-${20_000 + at}`));
    assert.ok(ids.length >= 12 * 39);
  } finally {
    await stand.close();
  }
});
