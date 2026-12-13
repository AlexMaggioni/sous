// The conformance kit on this package: its program, run as sous runs it, over its recordings.
// The kit runs dist/main.js, so `pnpm build` comes first.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";

test("the connector passes the conformance kit: every check and every case", async () => {
  const report = await runKit({ folder: fileURLToPath(new URL("..", import.meta.url)) });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
  for (const check of report.checks) assert.equal(check.status, "passed", JSON.stringify(check));
  assert.ok(report.cases.length > 0);
  for (const each of report.cases) assert.equal(each.status, "passed", JSON.stringify(each));
});
