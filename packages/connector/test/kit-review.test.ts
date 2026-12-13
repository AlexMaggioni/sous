// The kit's rules that its review added: a receive case is refused with its proof left out, a
// case gives only the secrets describe lists, a report's POST, PUT or PATCH gives its body and
// any other request sends none, the replay server sends no Date of the clock, a folder named
// .json is not a case, and stdout past 8 MB stops the program.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { GOOD_RECORDINGS, assertFails, caseOf, failedChecks, fixture, recordingsOf, recordingsWith } from "./helpers/kit.js";

test("check 6 fails when the connector accepts the case with its proof left out", async () => {
  const report = await runKit({ folder: fixture("lenient"), recordings: GOOD_RECORDINGS });
  assertFails(report, 6, /^03-receive-labeled\.json, check 6: The connector accepted the case with its proof left out\.$/);
  assert.deepEqual(failedChecks(report), [6]);
});

test("check 1 fails when a case gives a secret describe does not list", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => ({ ...kase, secrets: { ...kase.secrets, EXTRA_TOKEN: "x" } }),
  });
  const report = await runKit({ folder: fixture("good"), recordings });
  assertFails(report, 1, /^01-poll-first\.json, check 1: The case gives the secret EXTRA_TOKEN, which describe does not list\.$/);
  assert.deepEqual(failedChecks(report), [1]);
});

test("a report case whose POST gives no body is not valid", async () => {
  const recordings = recordingsWith({
    "05-report-done.json": (kase) => {
      delete kase.exchanges[0].request.body;
      return kase;
    },
  });
  const report = await runKit({ folder: fixture("good"), recordings });
  assert.deepEqual(caseOf(report, "05-report-done.json").sentences, [
    '05-report-done.json: The key "exchanges[0].request.body" is missing. A report case gives the body of each POST, PUT or PATCH.',
  ]);
});

test("check 7 fails when a DELETE sends a body", async () => {
  const recordings = recordingsOf({
    "01-report.json": {
      verb: "report",
      request: { delivery: { id: "1", source: "unlabel", kind: "labeled", at: "2026-12-13T10:00:00Z", raw: null }, status: "done", text: "Done.", run: "run-1" },
      exchanges: [{ request: { method: "DELETE", path: "/labels/sous" }, response: { status: 204 } }],
    },
  });
  const report = await runKit({ folder: fixture("unlabel"), recordings });
  assertFails(report, 7, /^01-report\.json, check 7: The connector sent DELETE \/labels\/sous with the body \{"label":"sous"\}, and the recording expects none\.$/);
});

test("the replay server's answers carry no Date header the recording does not give", async () => {
  const recordings = recordingsOf({
    "01-poll.json": {
      verb: "poll",
      cursor: null,
      exchanges: [{ request: { method: "GET", path: "/events" }, response: { body: [] } }],
      expect: { deliveries: [{ id: "1", kind: "opened", fields: { date: null } }], cursor: "1" },
    },
  });
  const report = await runKit({ folder: fixture("dated"), recordings });
  assert.deepEqual(caseOf(report, "01-poll.json").sentences, []);
});

test("a folder whose name ends in .json is not a case", async () => {
  const recordings = recordingsWith({});
  mkdirSync(join(recordings, "06-folder.json"));
  const report = await runKit({ folder: fixture("good"), recordings });
  assert.deepEqual(report.failures, []);
  assert.deepEqual(
    report.cases.map((kase) => kase.file),
    ["01-poll-first.json", "02-poll-restart.json", "03-receive-labeled.json", "04-receive-unsigned.json", "05-report-done.json"],
  );
});

test("a program that writes more than 8 MB on stdout is stopped, and its case fails", async () => {
  const recordings = recordingsOf({ "01-poll.json": { verb: "poll", cursor: null, exchanges: [], expect: { deliveries: [] } } });
  const report = await runKit({ folder: fixture("flood"), recordings, timeoutMs: 20_000 });
  assert.ok(
    caseOf(report, "01-poll.json").sentences.includes("01-poll.json, checks 2 and 4: The connector's poll wrote more than 8 MB on stdout, so the kit stopped it."),
    JSON.stringify(report.failures, null, 2),
  );
});
