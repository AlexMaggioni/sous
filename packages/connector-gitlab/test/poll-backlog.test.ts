// A poll after a backlog of 1000 issue events and 1000 comments, each on an issue of its own,
// stays within the 50 requests the README gives, and the next polls give the rest, each once.

import assert from "node:assert/strict";
import { test } from "node:test";
import { connector } from "../src/index.js";
import { issueEvent, issueOf, noteEvent, pollAt, serve, type Model } from "./helpers/gitlab.js";

/** The most requests one poll makes, as the README gives it. */
const MOST = 50;

test("polls after 1000 issue events and 1000 comments stay within 50 requests and give each event once", async () => {
  const model: Model = { events: [], issues: [issueOf(3, 100)], labels: new Map() };
  const stand = await serve(model);
  try {
    const base = await pollAt(connector, stand, null);
    const expected: string[] = [];
    for (let at = 0; at < 1000; at += 1) {
      const id = 10_000 + 2 * at;
      model.events.push(issueEvent(id, "closed", 100 + at), noteEvent(id + 1, 1100 + at));
      model.issues.push(issueOf(100 + at, id), issueOf(1100 + at, id + 1));
      expected.push(`event-${id}`, `note-${9000 + id + 1}`);
    }
    const ids: string[] = [];
    let cursor = base.cursor;
    for (let round = 0; round < 30; round += 1) {
      const answer = await pollAt(connector, stand, cursor);
      assert.ok(answer.requests.length <= MOST, `poll ${round + 1} made ${answer.requests.length} requests`);
      ids.push(...answer.deliveries.map((delivery) => delivery.id).filter((id) => !id.startsWith("label-")));
      cursor = answer.cursor;
    }
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual([...ids].sort(), [...expected].sort());
  } finally {
    await stand.close();
  }
});
