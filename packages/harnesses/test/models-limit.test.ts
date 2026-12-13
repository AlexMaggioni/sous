// models() of a program that never gives its list. Once the caller's limit passes, the adapter
// stops the program and rejects with the limit in seconds, so the caller can go on without the list.

import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHarness, type HarnessId } from "../src/index.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");

/** A program that prints the fake's version, and otherwise writes its process id and waits ten minutes. */
function silent(id: HarnessId, dir: string): string {
  const file = join(dir, id);
  writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) exec '${join(FAKES, id)}' --version;; esac\necho $$ > '${join(dir, "pid")}'\nexec sleep 600\n`);
  chmodSync(file, 0o755);
  return file;
}

/** The process id the program wrote, once it has written one. */
const pidIn = (dir: string) => (existsSync(join(dir, "pid")) ? Number(readFileSync(join(dir, "pid"), "utf8")) : undefined);

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** True once the process has ended, false when it still runs after five seconds. */
async function ends(pid: number): Promise<boolean> {
  for (const until = Date.now() + 5000; Date.now() < until; await new Promise((done) => setTimeout(done, 50))) {
    if (!alive(pid)) return true;
  }
  return false;
}

const NAMES: Record<HarnessId, string> = { claude: "Claude Code", codex: "Codex" };

for (const id of ["claude", "codex"] as const) {
  test(`${id}: models() stops a program that gives no list in the limit, and rejects`, { timeout: 15_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), `models-limit-${id}-`));
    // A program left running would hold the test's process for ten minutes.
    t.after(() => {
      const pid = pidIn(dir);
      if (pid !== undefined && alive(pid)) process.kill(pid, "SIGKILL");
    });
    await assert.rejects(createHarness(id, { path: silent(id, dir), env: {} }).models(undefined, 1000), { message: `${NAMES[id]} gave no list of its models in 1 second.` });
    const pid = pidIn(dir);
    assert.ok(pid !== undefined, "the adapter started the program");
    assert.equal(await ends(pid), true, "the program no longer runs");
  });
}
