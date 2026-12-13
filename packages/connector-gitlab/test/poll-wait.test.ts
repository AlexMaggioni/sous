// More new events than a poll reads the issues of. An event whose issue the poll did not read waits
// for a later poll, so each delivery still names its issue's title, link and labels.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, pollAt, serve, type Model } from "./helpers/gitlab.js";

test("an event whose issue a poll did not read comes later with the issue's title, link and labels", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let at = 0; at < 500; at += 1) {
      model.events.push(issueEvent(10_000 + at, "closed", 100 + at));
      model.issues.push({ ...issueOf(100 + at, 50), labels: ["bug"] });
    }
    const deliveries = [];
    let cursor = base.cursor;
    for (let round = 0; round < 5; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      deliveries.push(...answer.deliveries);
      cursor = answer.cursor;
    }
    assert.equal(deliveries.length, 500);
    for (const [at, delivery] of deliveries.entries()) {
      const iid = 100 + at;
      assert.deepEqual(
        { id: delivery.id, title: delivery.title, link: delivery.link, labels: delivery.labels },
        { id: `event-${10_000 + at}`, title: `Issue ${iid}`, link: `https://gitlab.com/acme/app/-/issues/${iid}`, labels: ["bug"] },
      );
    }
  } finally {
    await stand.close();
  }
});
