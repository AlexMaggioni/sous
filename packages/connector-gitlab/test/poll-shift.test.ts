// An event made while a poll reads the pages of a list moves the older events one place down, so
// the next page starts with an event the page before gave. The poll gives it once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, pollAt, serve, type Model } from "./helpers/gitlab.js";

test("an event that a new event pushes onto the next page comes once", async () => {
  const model: Model = { events: [issueEvent(200)], issues: [issueOf(3, 200)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    for (let id = 201; id <= 350; id += 1) model.events.push(issueEvent(id));
    let made = false;
    model.after = (path) => {
      if (made || !path.includes("target_type=issue")) return;
      made = true;
      model.events.push(issueEvent(351));
    };
    const first = await pollAt(connector, stand, base.cursor);
    model.after = undefined;
    const second = await pollAt(connector, stand, first.cursor);
    const ids = [...first.deliveries, ...second.deliveries].map((delivery) => delivery.id);
    assert.equal(first.deliveries.filter((delivery) => delivery.id === "event-250").length, 1);
    assert.deepEqual([...ids].sort(), Array.from({ length: 151 }, (_, at) => `event-${201 + at}`).sort());
  } finally {
    await stand.close();
  }
});
