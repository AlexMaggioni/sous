// models() of a program that fails at once, as a logged-out program can. The promise rejects with
// what the program said, as soon as it ends, so `sous catalog` shows the real problem and not the
// text of a list that came late.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHarness, type HarnessId } from "../src/index.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");

/** The limit the test gives models(). The program ends long before it. */
const LIMIT_MS = 8000;

const NAMES: Record<HarnessId, string> = { claude: "Claude Code", codex: "Codex" };

/** A program that prints the fake's version, and otherwise prints "no login" on stderr and exits 1. */
function failing(id: HarnessId): string {
  const file = join(mkdtempSync(join(tmpdir(), `models-failure-${id}-`)), id);
  writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) exec '${join(FAKES, id)}' --version;; esac\necho "no login" >&2\nexit 1\n`);
  chmodSync(file, 0o755);
  return file;
}

for (const id of ["claude", "codex"] as const) {
  test(`${id}: models() of a program that fails at once rejects with what the program said`, { timeout: 15_000 }, async () => {
    const began = Date.now();
    const failed = await createHarness(id, { path: failing(id), env: {} }).models(undefined, LIMIT_MS).then(
      (models) => new Error(`a list: ${models.join(", ")}`),
      (error: unknown) => error,
    );
    const took = Date.now() - began;
    assert.ok(failed instanceof Error, String(failed));
    assert.equal(failed.message, `${NAMES[id]} could not list its models: no login`, "the problem is what the program said");
    assert.doesNotMatch(failed.message, /gave no list of its models in/, "the problem is not the late list's");
    assert.ok(took < LIMIT_MS, `it rejected after ${took} ms, before the limit`);
  });
}
