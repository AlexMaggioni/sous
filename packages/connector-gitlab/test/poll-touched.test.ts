// 60 issues labeled within 3 seconds, as a bulk edit does. After the third poll, an issue a poll
// read is updated again, as a comment does, which moves it to the end of the issue list. Every
// label event still comes, each once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("an issue updated again after a poll read it does not make the polls skip another issue", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const start = Date.parse(time(1000));
    for (let at = 0; at < 60; at += 1) {
      const when = new Date(start + at * 40).toISOString();
      model.issues.push({ ...issueOf(10 + at, 0), updated_at: when, labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, when)]);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 12; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
      if (round === 2) model.issues.find((issue) => issue.iid === 10)!.updated_at = time(1100);
    }
    assert.deepEqual(ids.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id)), []);
    assert.deepEqual([...ids].sort(), Array.from({ length: 60 }, (_, at) => `label-${5000 + at}`));
  } finally {
    await stand.close();
  }
});
