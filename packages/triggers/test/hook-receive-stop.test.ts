// The part's stop returns once a receive's deliveries have their run requests answered, rather
// than spinning on promises that have settled. The scenario runs in a child process, which the
// test kills after its time limit, since such a spin starves every timer of its own process.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./fixtures/stop-after-receive.ts", import.meta.url));
const LIMIT_MS = 15_000;

test("stop returns after a receive whose run request waits on the engine", async () => {
  const child = spawn(process.execPath, ["--import", "tsx", SCRIPT], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const ended = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(false);
    }, LIMIT_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  assert.ok(ended, `The part's stop did not return within ${LIMIT_MS} ms. stderr: ${stderr}`);
  assert.equal(stdout, "stopped\n", stderr);
});
