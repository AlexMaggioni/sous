// Runs a connector written with the helper as sous runs it: `node <entry> <verb>`, the request on
// stdin, one JSON answer on stdout. The fixture imports the built package, which `pnpm test`
// builds first.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";

const entry = fileURLToPath(new URL("./fixtures/connector.mjs", import.meta.url));

/** Runs the fixture with a verb and a request, in an environment of PATH and the given names. */
function run(verb: string, request: unknown, env: Record<string, string> = {}) {
  const result = spawnSync(process.execPath, [entry, verb], {
    input: JSON.stringify(request),
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(result.error, undefined);
  const lines = result.stdout.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
  return { code: result.status, answer: JSON.parse(lines[0]), stderr: result.stderr };
}

test("poll reads its request on stdin and writes its answer alone on stdout", () => {
  const { code, answer, stderr } = run("poll", { settings: { prefix: "a" }, cursor: "4" }, { FIXTURE_TOKEN: "t0k" });
  assert.equal(code, 0, stderr);
  assert.deepEqual(answer, {
    deliveries: [{ id: "a-5", source: "fixture", kind: "opened", at: "2026-12-13T10:00:00Z", fields: { token: "t0k" }, raw: { next: 5 } }],
    cursor: "5",
  });
  assert.deepEqual(checkAnswer("poll", answer), []);
  assert.match(stderr, /polling a/);
});

test("describe answers from the definition, with only the verbs it defines", () => {
  const { code, answer } = run("describe", {});
  assert.equal(code, 0);
  assert.deepEqual(answer, { name: "fixture", version: "1.0.0", verbs: ["poll"], secrets: ["FIXTURE_TOKEN"] });
});

test("a missing secret writes an error that names it, and exits with 1", () => {
  const { code, answer } = run("poll", { settings: { prefix: "a" }, cursor: null });
  assert.equal(code, 1);
  assert.equal(typeof answer.error, "string");
  assert.ok(answer.error.includes("FIXTURE_TOKEN"), answer.error);
});

test("a verb the connector lacks writes an error and exits with 1", () => {
  const { code, answer } = run("report", { settings: {} }, { FIXTURE_TOKEN: "t0k" });
  assert.equal(code, 1);
  assert.deepEqual(Object.keys(answer), ["error"]);
  assert.ok(answer.error.includes("report"), answer.error);
});
