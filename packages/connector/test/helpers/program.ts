// Runs a fixture connector as sous runs it: `node <entry> <verb>`, the request on stdin.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The exit code, stdout and stderr of a fixture of test/fixtures run with a verb and a request. */
export function runFixture(fixture: string, verb: string, request: unknown) {
  const entry = fileURLToPath(new URL(`../fixtures/${fixture}`, import.meta.url));
  const result = spawnSync(process.execPath, [entry, verb], {
    input: JSON.stringify(request),
    env: { PATH: process.env.PATH ?? "" },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(result.error, undefined);
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}
