// Runs a connector with secrets per verb, whose receive reads the query, as sous runs it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAnswer } from "../src/index.js";
import { runFixture } from "./helpers/program.js";

/** The one JSON line of stdout. */
function answerOf(stdout: string): unknown {
  const lines = stdout.split("\n").filter(Boolean);
  assert.equal(lines.length, 1, stdout);
  return JSON.parse(lines[0]);
}

test("poll runs with its own secret while report's is absent", () => {
  const { code, stdout, stderr } = runFixture("per-verb.mjs", "poll", { settings: {}, cursor: null }, { FIXTURE_TOKEN: "t0k" });
  assert.equal(code, 0, `stdout: ${stdout}\nstderr: ${stderr}`);
  const answer = answerOf(stdout);
  assert.deepEqual(checkAnswer("poll", answer), []);
  assert.deepEqual((answer as { deliveries: { fields: unknown }[] }).deliveries[0].fields, { secrets: "FIXTURE_TOKEN" });
});

test("report without its own secret writes an error that names it", () => {
  const delivery = { id: "1", source: "per-verb", kind: "opened", at: "2026-12-13T10:00:00Z", raw: null };
  const request = { settings: {}, delivery, status: "done", text: "Done.", run: "run-1", results: {} };
  const { code, stdout } = runFixture("per-verb.mjs", "report", request, { FIXTURE_TOKEN: "t0k" });
  assert.equal(code, 1, stdout);
  const answer = answerOf(stdout) as { error: string };
  assert.ok(answer.error.includes("FIXTURE_REPORT_TOKEN"), answer.error);
});

test("receive reads the query on stdin", () => {
  const env = { FIXTURE_HOOK_SECRET: "h00k" };
  const good = runFixture("per-verb.mjs", "receive", { settings: {}, headers: {}, query: { secret: "h00k", id: "7" }, body64: "" }, env);
  assert.equal(good.code, 0, `stdout: ${good.stdout}\nstderr: ${good.stderr}`);
  const answer = answerOf(good.stdout);
  assert.deepEqual(checkAnswer("receive", answer), []);
  assert.deepEqual(answer, {
    accept: true,
    deliveries: [{ id: "7", source: "per-verb", kind: "opened", at: "2026-12-13T10:00:00Z", raw: { query: { secret: "h00k", id: "7" } } }],
  });
  const bad = runFixture("per-verb.mjs", "receive", { settings: {}, headers: {}, query: { secret: "h00j", id: "7" }, body64: "" }, env);
  assert.equal(bad.code, 0, bad.stderr);
  assert.deepEqual(answerOf(bad.stdout), { accept: false, why: "The address's secret does not match." });
});

test("describe lists each secret of every verb once", () => {
  const { code, stdout } = runFixture("per-verb.mjs", "describe", {});
  assert.equal(code, 0, stdout);
  assert.deepEqual(answerOf(stdout), {
    name: "per-verb",
    version: "1.0.0",
    verbs: ["poll", "receive", "report"],
    secrets: ["FIXTURE_TOKEN", "FIXTURE_HOOK_SECRET", "FIXTURE_REPORT_TOKEN"],
  });
});
