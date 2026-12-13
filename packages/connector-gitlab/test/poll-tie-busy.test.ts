// A tie of 5000 issues, more than one poll can list, while 150 issue events wait. The polls before
// read the label events of 4700 of the tie's issues. A poll whose event lists take more than a page
// each lists fewer pages of the tie, so it says nothing of the tie and gives the events. The next
// poll, with no event waiting, fails with the sentence that names the tie.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues that share one update time. */
const TIE = 5000;

/** The issues of the tie whose label events the polls before read: every page a quiet poll lists. */
const READ = 4700;

test("a tie too large for a poll does not fail a poll that gives waiting events", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map(), now: time(1060) };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const start = JSON.parse(base.cursor) as { issues: string; labels: string; read: [number, string, boolean][] };
    for (let at = 0; at < TIE; at += 1) {
      model.issues.push({ ...issueOf(10 + at, 1000), labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, time(1000))]);
    }
    const events = Array.from({ length: 150 }, (_, at) => issueEvent(2000 + at, "closed", 3));
    model.events.push(...events);
    start.issues = time(1000);
    start.read = Array.from({ length: READ }, (_, at): [number, string, boolean] => [10 + at, time(1000), false]);
    const busy = await pollAt(connector, stand, JSON.stringify(start));
    assert.deepEqual(
      busy.deliveries.map((delivery) => delivery.id),
      events.map((event) => `event-${event.id}`),
    );
    const moved = JSON.parse(busy.cursor) as { issues: string; labels: string };
    assert.ok(Date.parse(moved.issues) <= Date.parse(time(1000)), moved.issues);
    assert.equal(moved.labels, start.labels);
    await assert.rejects(pollAt(connector, stand, busy.cursor), (error: Error) => {
      assert.match(error.message, /acme\/app/);
      assert.ok(error.message.includes(time(1000)), error.message);
      assert.match(error.message, new RegExp(`\\b${READ}\\b`));
      return true;
    });
  } finally {
    await stand.close();
  }
});
