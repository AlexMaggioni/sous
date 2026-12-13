// A run request that gets no answer fails after the part's time limit, so it does not hold the
// trigger's queue: the next delivery still goes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { triggersPart } from "../src/index.js";
import { setup } from "./helpers/part.js";

const FILE = `triggers:
  nightly:
    clock: "* * * * *"
    workflow: update-deps
`;

test("a run request with no answer fails after the time limit, and the next minute still fires", async () => {
  const s = await setup((options) => triggersPart({ ...options, requestLimit: 200 }), FILE, new Date("2027-01-04T10:00:30.000Z"));
  try {
    await s.call("POST", ["on"], { body: { project: s.project, names: ["nightly"] } });
    const late = () => new Promise<{ status: number; json: unknown }>((done) => setTimeout(() => done({ status: 201, json: { id: "run-1" } }), 2000));
    s.engine.answer = (_start, index) => (index === 0 ? late() : { status: 201, json: { id: "run-2" } });
    for (const time of ["2027-01-04T10:01:05.000Z", "2027-01-04T10:02:05.000Z"]) {
      s.clock.now = new Date(time);
      await s.part.tick!();
    }
    await s.part.stop();
    const lines = await s.log();
    assert.deepEqual(
      lines.map((line) => [line.outcome, line.why ?? line.run]),
      [
        ["failed", "The server did not answer the run request within 0.2 seconds. The run may have started: sous status shows it."],
        ["started", "run-2"],
      ],
    );
  } finally {
    await s.close();
  }
});
