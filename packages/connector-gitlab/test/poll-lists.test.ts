// The issue events and the comments are two lists that share one id sequence. An event made while
// poll reads one list must still come, on that poll or the next (review blocker 1).

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, noteEvent, pollAt, serve, type Model } from "./helpers/gitlab.js";

test("an issue event and a comment made between the reads of the two lists each come once", async () => {
  const model: Model = { events: [issueEvent(200), noteEvent(190)], issues: [issueOf(3, 200)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    let landed = false;
    model.after = (path) => {
      if (landed || !path.includes("/events?")) return;
      landed = true;
      model.events.push(issueEvent(201, "closed"), noteEvent(202));
      model.issues = [{ ...issueOf(3, 202), state: "closed" }];
    };
    const first = await pollAt(connector, stand, base.cursor);
    model.after = undefined;
    const second = await pollAt(connector, stand, first.cursor);
    const third = await pollAt(connector, stand, second.cursor);
    const ids = [...first.deliveries, ...second.deliveries, ...third.deliveries].map((delivery) => delivery.id);
    assert.deepEqual(ids.sort(), ["event-201", "note-9202"]);
  } finally {
    await stand.close();
  }
});
