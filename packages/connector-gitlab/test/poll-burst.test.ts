// A burst of 100 issues labeled within a second. The README gives about 45 issues a poll when
// GitLab's answers carry a Date header, as gitlab.com's do, and half that without one, since each
// issue updated within 5 seconds of the newest time GitLab showed is read once more.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueOf, labelAdded, pollAt, serve, time, type Model } from "./helpers/gitlab.js";

/** The issues of the burst. */
const BURST = 100;

/** The issues a poll reads the label events of, as the README gives it. */
const A_POLL = 45;

/** The polls until every label event of the burst came, each once, with the server's clock or none. */
async function pollsFor(now: string | undefined): Promise<number> {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map(), ...(now ? { now } : {}) };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const start = Date.parse(time(1000));
    for (let at = 0; at < BURST; at += 1) {
      const when = new Date(start + at * 10).toISOString();
      model.issues.push({ ...issueOf(10 + at, 0), updated_at: when, labels: ["sous"] });
      model.labels.set(10 + at, [labelAdded(5000 + at, when)]);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 1; round <= 20; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      ids.push(...answer.deliveries.map((delivery) => delivery.id));
      cursor = answer.cursor;
      if (new Set(ids).size === BURST) {
        assert.equal(ids.length, BURST);
        return round;
      }
    }
    return Infinity;
  } finally {
    await stand.close();
  }
}

test("a burst of 100 labeled issues comes in the polls the README gives", async () => {
  assert.ok((await pollsFor(time(1060))) <= Math.ceil(BURST / A_POLL));
  assert.ok((await pollsFor(undefined)) <= 2 * Math.ceil(BURST / A_POLL));
});
