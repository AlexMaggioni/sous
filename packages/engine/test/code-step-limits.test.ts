// What bounds a code step besides its exit: a time limit that holds even when the step left a
// process behind with its pipes, and a cap on the size of the result it writes.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runCodeStep } from "../src/code-steps.js";

describe("a code step's time limit", () => {
  it("ends the step even when a process it started left the group and keeps the pipes open", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "engine-limits-"));
    const pidFile = join(cwd, "stray.pid");
    // A grandchild in a group of its own, with the step's stdout and stderr, outlives the kill.
    const stray = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(require("node:child_process").spawn("sleep", ["60"], { detached: true, stdio: "inherit" }).pid))`;
    const started = Date.now();
    try {
      await assert.rejects(runCodeStep({ kind: "sh", command: `${JSON.stringify(process.execPath)} -e '${stray}'; sleep 60` }, { cwd, timeoutMs: 500 }), /timed out/);
      assert.ok(Date.now() - started < 10_000, `the step ended ${Date.now() - started} ms after it started`);
    } finally {
      if (existsSync(pidFile)) {
        try {
          process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
        } catch {
          // already gone
        }
      }
    }
  });
});

describe("a code step's result", () => {
  it("fails the step when it is larger than the cap", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "engine-limits-"));
    const command = `printf '"%s"' "$(head -c 2000 /dev/zero | tr '\\0' a)" > "$SOUS_RESULT"`;
    await assert.rejects(runCodeStep({ kind: "sh", command }, { cwd, maxResultBytes: 1000 }), /wrote a result of 2002 bytes, more than the 1000 it may/);
    const result = await runCodeStep({ kind: "sh", command }, { cwd, maxResultBytes: 4000 });
    assert.equal(result.code, 0);
  });
});
