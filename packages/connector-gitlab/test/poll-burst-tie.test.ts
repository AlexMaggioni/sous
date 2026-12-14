// A burst of 100 issues that share one update time, as a bulk edit can give. A poll that stops for
// lack of requests among them starts the next list at that time, and reads again none of the issues
// it read there, since they were updated more than 5 seconds before GitLab's Date. The burst comes
// in the polls the README gives, about 45 issues a poll.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues of the burst. */
const BURST = 100;

/** The issues a poll reads the label events of, as the README gives it. */
const A_POLL = 45;

test("a burst of 100 labeled issues with one update time comes in the polls the README gives", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map(), now: time(1060) };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < BURST; at += 1) {
      model.issues.push({ ...issueOf(10 + at, 1000), labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, time(1000))]);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < Math.ceil(BURST / A_POLL); round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.deepEqual(ids.filter((id) => ids.indexOf(id) !== ids.lastIndexOf(id)), []);
    assert.deepEqual([...ids].sort(), Array.from({ length: BURST }, (_, at) => `label-${5000 + at}`));
  } finally {
    await stand.close();
  }
});
