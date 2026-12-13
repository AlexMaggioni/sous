// 5000 issues share one update time, more than one poll can list in its 50 requests at 100 issues a
// page. The polls before read the label events of 4698 of them. A poll lists the tie again from its
// first page each time, and reads the next issue while it has requests left. Once listing the issues
// read takes every request, the poll fails with a sentence that names the project, the time and the
// issues read. No cursor moves the issue list or the labels time past the tie, so its other issues'
// label events are not lost.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues that share one update time. */
const TIE = 5000;

/** The issues of the tie whose label events the polls before read. */
const READ = 4698;

test("a tie of more issues than a poll can list fails the poll and moves no cursor past it", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map(), now: time(1060) };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const start = JSON.parse(base.cursor) as { issues: string; labels: string; read: [number, string, boolean][] };
    for (let at = 0; at < TIE; at += 1) {
      model.issues.push({ ...issueOf(10 + at, 1000), labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, time(1000))]);
    }
    start.issues = time(1000);
    start.read = Array.from({ length: READ }, (_, at): [number, string, boolean] => [10 + at, time(1000), false]);
    let cursor = JSON.stringify(start);
    for (const next of [READ, READ + 1]) {
      const answer = await pollAt(connector, stand, cursor);
      assert.deepEqual(
        answer.deliveries.map((delivery) => delivery.id),
        [`label-${5000 + next}`],
      );
      cursor = answer.cursor;
      const moved = JSON.parse(cursor) as { issues: string; labels: string };
      assert.ok(Date.parse(moved.issues) <= Date.parse(time(1000)), moved.issues);
      assert.equal(moved.labels, start.labels);
    }
    await assert.rejects(pollAt(connector, stand, cursor), (error: Error) => {
      assert.match(error.message, /acme\/app/);
      assert.ok(error.message.includes(time(1000)), error.message);
      assert.match(error.message, new RegExp(`\\b${READ + 2}\\b`));
      return true;
    });
  } finally {
    await stand.close();
  }
});
