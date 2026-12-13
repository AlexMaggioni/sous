// More issues than one page share one update time. The polls read past that page, so the label
// events of every one of them come, each once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("100 issues updated at the same time give all their label events over several polls", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < 100; at += 1) {
      model.issues.push(issueOf(10 + at, 1000));
      model.labels.set(10 + at, [labelAdded(5000 + at, time(1000))]);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 10; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual([...ids].sort(), Array.from({ length: 100 }, (_, at) => `label-${5000 + at}`));
  } finally {
    await stand.close();
  }
});
