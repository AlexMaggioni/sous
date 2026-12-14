// The stand-in connector passes the conformance kit: its recordings, taken from its own ticket
// service by record.mjs, cover poll, receive and report, and every check of the kit passes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runKit } from "@sous-run/connector/kit";
import { STAND_IN } from "./helpers/stand-in.js";

test("the stand-in passes each of the kit's seven checks, with cases for every verb", async () => {
  const report = await runKit({ folder: STAND_IN });
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.checks.map(({ check, status }) => [check, status]),
    [1, 2, 3, 4, 5, 6, 7].map((check) => [check, "passed"]),
  );
  assert.deepEqual([...new Set(report.cases.map((one) => one.verb))].sort(), ["poll", "receive", "report"]);
  for (const one of report.cases) assert.equal(one.status, "passed", one.file);
  assert.equal(report.ok, true);
});
