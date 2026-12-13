// The conformance kit runs the built program on the package's recordings, as sous runs it. The
// package's build comes first: pnpm test builds every package before it runs the tests.

import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";
import { name } from "../src/index.js";

test("the Linear connector passes every check and every case of the conformance kit", async () => {
  assert.equal(name, "linear");
  const report = await runKit({ folder: fileURLToPath(new URL("..", import.meta.url)) });
  assert.deepEqual(report.failures, []);
  assert.ok(report.checks.length > 0 && report.cases.length > 0);
  assert.deepEqual(report.checks.filter((check) => check.status !== "passed").map((check) => check.status), []);
  assert.deepEqual(report.cases.filter((one) => one.status !== "passed"), []);
  assert.equal(report.ok, true);
});
