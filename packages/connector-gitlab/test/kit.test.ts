// The conformance kit of design 6.4 on this package: the built program, run as sous runs it, against
// every case of recordings/. It needs `pnpm build` first, as the root `pnpm test` does.

import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";

const folder = fileURLToPath(new URL("..", import.meta.url));

test("the GitLab connector passes every check and every case of the conformance kit", async () => {
  const report = await runKit({ folder });
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.checks.map(({ check, status }) => ({ check, status })),
    [1, 2, 3, 4, 5, 6, 7].map((check) => ({ check, status: "passed" })),
  );
  const files = readdirSync(new URL("../recordings/", import.meta.url)).filter((file) => file.endsWith(".json")).sort();
  assert.deepEqual(
    report.cases.map(({ file, status }) => ({ file, status })),
    files.map((file) => ({ file, status: "passed" })),
  );
  assert.equal(report.ok, true);
});
