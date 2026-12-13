// A poll reads the issues of new events in 2 lists of 100 at most, so the label reads keep room in
// the request budget. With 2000 events on issues the issue list does not give, an updated issue's
// 1000 label events, 10 pages, still come in the first poll.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, labelAdded, noteEvent, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

test("the label events of an updated issue come in the first poll while 2000 events on other issues wait", async () => {
  const model: Model = { events: [], issues: [issueOf(7, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < 1000; at += 1) {
      const id = 10_000 + 2 * at;
      model.events.push(issueEvent(id, "closed", 100 + at), noteEvent(id + 1, 1100 + at));
      model.issues.push(issueOf(100 + at, 50), issueOf(1100 + at, 50));
    }
    const labels = Array.from({ length: 1000 }, (_, at) => labelAdded(50_000 + at, time(1000 + at)));
    model.issues[0] = issueOf(7, 5000);
    model.labels.set(7, labels);
    const answer = await pollAt(connector, stand, base.cursor);
    const given = answer.deliveries.map((delivery) => delivery.id).filter((id) => id.startsWith("label-"));
    assert.deepEqual(given.sort(), labels.map((label) => `label-${label.id}`).sort());
  } finally {
    await stand.close();
  }
});
