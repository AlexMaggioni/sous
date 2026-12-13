// GitLab.com's Free plan allows 100 authenticated API requests a minute. A poll after many issue
// updates reads their label events over several polls, each well under that (review blocker 3).

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** Half of GitLab.com's Free limit, so two polls in one minute stay under it. */
const BUDGET = 50;

test("150 updated issues reach every label event over several polls, each under the request budget", async () => {
  const model: Model = { events: [], issues: [], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < 150; at += 1) {
      const iid = 10 + at;
      model.issues.push({ ...issueOf(iid, 1000 + at), labels: ["sous"] });
      model.labels.set(iid, [labelAdded(5000 + at, time(1000 + at))]);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 10; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      assert.ok(answer.requests.length <= BUDGET, `poll ${round + 1} made ${answer.requests.length} requests`);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual(ids, Array.from({ length: 150 }, (_, at) => `label-${5000 + at}`));
  } finally {
    await stand.close();
  }
});
