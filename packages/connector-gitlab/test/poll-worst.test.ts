// The worst case of the README: 1000 issue events and 1000 comments, each on an issue the issue list
// does not give, and an updated issue with 1000 label events. Each poll stays within 50 requests,
// and the polls give every event and every label event once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, labelAdded, noteEvent, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The most requests one poll makes, as the README gives it. */
const MOST = 50;

test("polls after 2000 events on unlisted issues and 1000 label events on one issue stay within 50 requests", async () => {
  const model: Model = { events: [], issues: [issueOf(7, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const expected: string[] = [];
    for (let at = 0; at < 1000; at += 1) {
      const id = 10_000 + 2 * at;
      model.events.push(issueEvent(id, "closed", 100 + at), noteEvent(id + 1, 1100 + at));
      model.issues.push(issueOf(100 + at, 50), issueOf(1100 + at, 50));
      expected.push(`event-${id}`, `note-${9000 + id + 1}`);
    }
    const labels = Array.from({ length: 1000 }, (_, at) => labelAdded(50_000 + at, time(1000 + at)));
    model.issues[0] = issueOf(7, 5000);
    model.labels.set(7, labels);
    expected.push(...labels.map((label) => `label-${label.id}`));
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 30; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      assert.ok(answer.requests.length <= MOST, `poll ${round + 1} made ${answer.requests.length} requests`);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
    }
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual([...ids].sort(), [...expected].sort());
  } finally {
    await stand.close();
  }
});
