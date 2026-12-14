// POST /triggers/check-connector (triggers design 10): the body is { path }, an absolute connector
// folder. The part runs the conformance kit on it and answers the kit's report as it is. A path
// that is not absolute, or a body of another shape, is a 400 with a sentence. A folder the kit
// cannot read is no 400: the report says why, with ok false.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runKit, type KitReport } from "@sous-run/connector/kit";
import type { ConnectorCheckRequest, ConnectorReport } from "@sous-run/sdk";
import { triggersPart } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { STAND_IN, tempFolder } from "./helpers/stand-in.js";

/** True when A and B are the same shape, each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// The sdk re-declares the kit's report, since it imports nothing of ours. These fail the type
// check when the two shapes drift apart.
const sameReport: Same<KitReport, ConnectorReport> = true;
const sameRequest: Same<ConnectorCheckRequest, { path: string }> = true;

const AT = new Date("2027-01-04T10:00:30.000Z");

/** Runs the body on a fresh setup, then closes it. */
async function within(body: (s: Setup) => Promise<void>): Promise<void> {
  const s = await setup(triggersPart, "triggers: {}\n", AT);
  try {
    await body(s);
  } finally {
    await s.close();
  }
}

test("the call answers the kit's report for the stand-in's folder, ok and as runKit gives it", async () => {
  assert.deepEqual([sameReport, sameRequest], [true, true]);
  await within(async (s) => {
    const answered = await s.call("POST", ["check-connector"], { body: { path: STAND_IN } });
    assert.equal(answered.status, 200, JSON.stringify(answered.json));
    const report = answered.json as ConnectorReport;
    assert.deepEqual(report.failures, []);
    assert.equal(report.ok, true);
    assert.deepEqual(report, await runKit({ folder: STAND_IN }));
  });
});

test("a relative path and a body of another shape are refused with a 400 and a sentence", async () => {
  await within(async (s) => {
    const refused: Array<[unknown, string]> = [
      [{ path: "test/connectors/stand-in" }, 'The call needs path, the connector folder as an absolute path, and "test/connectors/stand-in" is not absolute.'],
      [{}, "The call needs path, the connector folder as an absolute path."],
      [{ path: 3 }, "The call needs path, the connector folder as an absolute path."],
      [{ path: "" }, "The call needs path, the connector folder as an absolute path."],
      [{ folder: STAND_IN }, "The call takes path only, and it has folder."],
      [{ path: STAND_IN, recordings: "/elsewhere" }, "The call takes path only, and it has recordings."],
      [["/a"], "The call needs a JSON object."],
    ];
    for (const [body, sentence] of refused) {
      const answered = await s.call("POST", ["check-connector"], { body });
      assert.deepEqual(answered, { status: 400, json: { error: sentence } }, JSON.stringify(body));
    }
  });
});

test("a folder with no package.json gives the kit's report with ok false and the kit's sentence", async () => {
  const folder = tempFolder();
  await within(async (s) => {
    const answered = await s.call("POST", ["check-connector"], { body: { path: folder } });
    assert.equal(answered.status, 200, JSON.stringify(answered.json));
    const report = answered.json as ConnectorReport;
    assert.equal(report.ok, false);
    assert.deepEqual(report.failures, [`The package.json of ${folder} does not exist.`]);
    assert.deepEqual(report, await runKit({ folder }));
  });
});
