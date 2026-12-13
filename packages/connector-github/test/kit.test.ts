// The conformance kit of design 6.4 on this package: the program its package.json names, run
// against every case in recordings/, passes each of the seven checks and each case.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";

test("the GitHub connector passes the conformance kit, every check and every case", async () => {
  const report = await runKit({ folder: fileURLToPath(new URL("..", import.meta.url)) });
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.checks.map(({ check, status }) => [check, status]),
    [1, 2, 3, 4, 5, 6, 7].map((check) => [check, "passed"]),
  );
  assert.ok(report.cases.length >= 14, `only ${report.cases.length} cases`);
  assert.deepEqual(
    report.cases.filter(({ status }) => status !== "passed").map(({ file }) => file),
    [],
  );
  assert.equal(report.ok, true);
});
