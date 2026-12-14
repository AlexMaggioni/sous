// The conformance kit runs the built connector program, dist/main.js, against recordings/, as
// sous runs it. pnpm build comes first.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";

test("the connector passes every check and every case of the conformance kit", async () => {
  const report = await runKit({ folder: fileURLToPath(new URL("..", import.meta.url)) });
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.checks.map(({ check, status }) => ({ check, status })),
    [1, 2, 3, 4, 5, 6, 7].map((check) => ({ check, status: "passed" })),
  );
  assert.equal(report.cases.length, 10);
  assert.deepEqual(report.cases.filter((one) => one.status !== "passed"), []);
  assert.equal(report.ok, true);
});
