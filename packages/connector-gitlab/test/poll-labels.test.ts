// GitLab can write a label event a few milliseconds after it saves the issue's update. The label
// event comes once, not again on each later poll (review warning 2).

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, type Model } from "./helpers/gitlab.js";

test("a label event written just after its issue's update comes once", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const issue = { ...issueOf(3, 500), labels: ["sous"] };
    model.issues = [issue];
    model.labels.set(3, [labelAdded(61, new Date(Date.parse(issue.updated_at) + 4).toISOString())]);
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 3; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual(ids, ["label-61"]);
  } finally {
    await stand.close();
  }
});
