// GitLab filters events by visibility after it pages them, so a page can be short or empty while
// later pages hold events. poll follows x-next-page, and the baseline looks past hidden events
// (review blocker 2).

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector, PAGES } from "../src/index.js";
import { issueEvent, issueOf, pollAt, serve, type Model } from "./helpers/gitlab.js";

/** The ids from `from` to `to`, both included, rising. */
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, at) => from + at);

test("poll reads past a page that a hidden event made shorter than a full one", async () => {
  const model: Model = { events: [issueEvent(200)], issues: [issueOf(3, 200)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    model.events.push(...range(201, 400).map((id) => ({ ...issueEvent(id), hidden: id === 301 })));
    const answer = await pollAt(connector, stand, base.cursor);
    const expected = range(201, 400).filter((id) => id !== 301).map((id) => `event-${id}`);
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.id), expected);
    assert.equal(answer.requests.filter((path) => path.includes("target_type=issue")).length, 3);
    assert.ok(3 <= PAGES);
    const again = await pollAt(connector, stand, answer.cursor);
    assert.deepEqual(again.deliveries, []);
  } finally {
    await stand.close();
  }
});

test("a baseline whose newest page of events is all hidden starts at the newest event it can see", async () => {
  const model: Model = {
    events: range(1, 250).map((id) => ({ ...issueEvent(id), hidden: id > 150 })),
    issues: [issueOf(3, 250)],
    labels: new Map(),
  };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    assert.deepEqual(base.deliveries, []);
    model.events.push(issueEvent(251, "closed"));
    const answer = await pollAt(connector, stand, base.cursor);
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.id), ["event-251"]);
  } finally {
    await stand.close();
  }
});

test("a baseline that sees no event at all does not start from the project's first event", async () => {
  const model: Model = {
    events: range(1, 50).map((id) => ({ ...issueEvent(id), hidden: true })),
    issues: [issueOf(3, 60)],
    labels: new Map(),
  };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    model.events = [...range(1, 50).map((id) => issueEvent(id)), issueEvent(300, "closed")];
    const answer = await pollAt(connector, stand, base.cursor);
    assert.deepEqual(answer.deliveries.map((delivery) => delivery.id), ["event-300"]);
  } finally {
    await stand.close();
  }
});
