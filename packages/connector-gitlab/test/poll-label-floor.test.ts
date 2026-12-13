// While the polls go through more updated issues than one poll reads, a label event made before
// a later edit of its issue still comes, though the issue sorts after the first poll's page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("a label event older than the updates of the first page comes when its issue's later page does", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < 50; at += 1) model.issues.push(issueOf(10 + at, 1000 + at));
    model.labels.set(55, [labelAdded(7000, time(500))]);
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 4; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual(ids, ["label-7000"]);
  } finally {
    await stand.close();
  }
});
