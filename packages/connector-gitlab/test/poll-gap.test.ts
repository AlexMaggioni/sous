// GitLab can make a label event visible a moment after a poll read its issue's label events, while
// a later issue's update moves the next issue list past it. The next poll still gives it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("a label event that shows after its issue's label read, older than a later update, comes on the next poll", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const at = Date.parse(time(500));
    model.issues = [issueOf(3, 100), { ...issueOf(4, 500), labels: ["sous"] }, { ...issueOf(5, 500), updated_at: new Date(at + 2).toISOString() }];
    model.after = (path) => {
      if (!path.includes("/issues/4/resource_label_events") || model.labels.has(4)) return;
      model.labels.set(4, [labelAdded(81, new Date(at + 1).toISOString())]);
    };
    const first = await pollAt(connector, stand, base.cursor);
    model.after = undefined;
    const ids = [...first.deliveries.map((delivery) => delivery.id)];
    let cursor = first.cursor;
    for (let round = 0; round < 2; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual(ids, ["label-81"]);
  } finally {
    await stand.close();
  }
});
