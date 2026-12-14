// Design 6.4, check 7: each exchange that is a POST, PUT or PATCH gives its body, and the body
// rule holds for the exchanges of every case, poll cases too. The graphql fixture polls with a
// POST, as Linear does.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { caseOf, fixture, recordingsOf } from "./helpers/kit.js";

/** A poll case of the graphql fixture whose one exchange is a POST, with the request's parts given. */
function pollCase(request: Record<string, unknown>): object {
  return {
    verb: "poll",
    cursor: null,
    exchanges: [{ request: { path: "/graphql", ...request }, response: { body: { events: [{ id: 1 }] } } }],
    expect: { deliveries: [{ id: "1", kind: "opened" }], cursor: "1" },
  };
}

test("a poll case whose POST gives its body passes", async () => {
  const recordings = recordingsOf({ "01-poll.json": pollCase({ method: "POST", body: { query: "{ events { id } }" } }) });
  const report = await runKit({ folder: fixture("graphql"), recordings });
  assert.deepEqual(caseOf(report, "01-poll.json").sentences, []);
});

test("a poll case whose POST gives no body is not valid, by check 7's body rule", async () => {
  const recordings = recordingsOf({ "01-poll.json": pollCase({ method: "POST" }) });
  const report = await runKit({ folder: fixture("graphql"), recordings });
  assert.deepEqual(
    caseOf(report, "01-poll.json").sentences,
    ['01-poll.json: The key "exchanges[0].request.body" is missing. A poll case gives the body of each POST, PUT or PATCH.'],
    "Design 6.4 check 7: a poll case's POST exchange must give its body.",
  );
  assert.equal(report.ok, false, "Design 6.4 check 7: a poll case's POST exchange with no body must fail the kit.");
});
