// models() of a Codex whose server answers model/list with an error and keeps running. The promise
// rejects with that answer. What the server printed on stderr is its log, and the problem is the
// answer: stderr says why only when the program has ended.

import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHarness } from "../src/index.js";

const FAKES = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fakes");
const ANSWER = "The model list is not available for this account.";
const LOG = "WARN codex_core::config: a log line the server prints as it starts";

/** A server that logs a line on stderr, answers initialize, answers model/list with ANSWER as an error, and runs until its stdin closes. */
const SERVER = `import { createInterface } from "node:readline";
process.stderr.write(${JSON.stringify(`${LOG}\n`)});
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  if (message.method === "initialize") send({ id: message.id, result: { userAgent: "codex" } });
  if (message.method === "model/list") send({ id: message.id, error: { code: -32603, message: ${JSON.stringify(ANSWER)} } });
}
`;

/** A program that prints the fake's version, and otherwise runs SERVER. */
function refusing(): string {
  const dir = mkdtempSync(join(tmpdir(), "codex-models-error-"));
  writeFileSync(join(dir, "server.mjs"), SERVER);
  const file = join(dir, "codex");
  writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) exec '${join(FAKES, "codex")}' --version;; esac\nexec '${process.execPath}' '${join(dir, "server.mjs")}'\n`);
  chmodSync(file, 0o755);
  return file;
}

test("codex: models() of a server that answers model/list with an error rejects with that answer, not its stderr log", { timeout: 15_000 }, async () => {
  const failed = await createHarness("codex", { path: refusing(), env: {} })
    .models()
    .then(
      (models) => new Error(`a list: ${models.join(", ")}`),
      (error: unknown) => error,
    );
  assert.ok(failed instanceof Error, String(failed));
  assert.equal(failed.message, `Codex could not list its models: ${ANSWER}`);
});
