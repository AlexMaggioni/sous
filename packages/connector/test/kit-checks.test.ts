// The seven checks of the conformance kit (design 6.4): the tracker passes them all, and each
// fixture that breaks one rule fails its check with its sentence. The fixtures import the built
// package by its name, which `pnpm test` builds first.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { GOOD_RECORDINGS, assertFails, caseOf, checkOf, failedChecks, fixture, recordingsOf, recordingsWith } from "./helpers/kit.js";

/** The kit's report on a fixture connector and the good recordings, or the given ones. */
function kit(name: string, recordings = GOOD_RECORDINGS) {
  return runKit({ folder: fixture(name), recordings });
}

test("the tracker passes every check, and every case passes", async () => {
  const report = await runKit({ folder: fixture("good") });
  assert.deepEqual(report.failures, []);
  assert.equal(report.ok, true);
  assert.deepEqual(
    report.checks.map(({ check, status, sentences }) => ({ check, status, sentences })),
    [1, 2, 3, 4, 5, 6, 7].map((check) => ({ check, status: "passed", sentences: [] })),
  );
  for (const check of report.checks) assert.ok(check.rule.length > 0, `check ${check.check} says no rule`);
  assert.deepEqual(
    report.cases.map(({ file, verb, status }) => ({ file, verb, status })),
    [
      { file: "01-poll-first.json", verb: "poll", status: "passed" },
      { file: "02-poll-restart.json", verb: "poll", status: "passed" },
      { file: "03-receive-labeled.json", verb: "receive", status: "passed" },
      { file: "04-receive-unsigned.json", verb: "receive", status: "passed" },
      { file: "05-report-done.json", verb: "report", status: "passed" },
    ],
  );
});

test("check 1 fails when the recordings use a verb describe does not list", async () => {
  const report = await kit("no-report");
  assertFails(report, 1, /^05-report-done\.json, check 1: The case uses report, which describe does not list\.$/);
  assert.deepEqual(failedChecks(report), [1]);
  assert.equal(checkOf(report, 7).status, "skipped");
  assert.equal(caseOf(report, "05-report-done.json").status, "failed");
});

test("check 2 fails on a delivery without at, from the kit's own check of the answer", async () => {
  const recordings = recordingsOf({
    "01-poll.json": { verb: "poll", settings: {}, secrets: {}, cursor: "0", exchanges: [], expect: { deliveries: [{ id: "1", kind: "opened" }] } },
  });
  const report = await kit("raw", recordings);
  assertFails(report, 2, /^01-poll\.json, check 2: Delivery 1: the delivery's at must be an ISO time/);
});

test("check 2 fails on a delivery without at, which the helper refuses", async () => {
  const report = await kit("no-at");
  assertFails(report, 2, /^01-poll-first\.json, checks 2 and 4: The connector's poll failed: .*Delivery 1: the delivery's at must be an ISO time/);
  assert.deepEqual(failedChecks(report), [2, 4, 5]);
});

test("check 2 fails when a delivery's kind is not the one expect gives", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => {
      kase.expect.deliveries[1].kind = "unlabeled";
      return kase;
    },
  });
  const report = await kit("good", recordings);
  assertFails(report, 2, /^01-poll-first\.json, check 2: Delivery 2: expect gives the kind "unlabeled", and the connector answered "labeled"\.$/);
  assert.deepEqual(failedChecks(report), [2]);
});

test("check 2 fails when a key expect gives beyond id, kind and item does not match", async () => {
  const recordings = recordingsWith({
    "02-poll-restart.json": (kase) => {
      kase.expect.deliveries[0].actor = { name: "ana", bot: false };
      return kase;
    },
  });
  const report = await kit("good", recordings);
  assertFails(report, 2, /^02-poll-restart\.json, check 2: Delivery 1: expect gives the actor \{"name":"ana","bot":false\}, and the connector answered \{"name":"bo","bot":false\}\.$/);
  assert.deepEqual(failedChecks(report), [2]);
});

test("check 2 fails when the connector answers more deliveries than expect lists", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => {
      kase.expect.deliveries.pop();
      return kase;
    },
  });
  const report = await kit("good", recordings);
  assertFails(report, 2, /^01-poll-first\.json, check 2: expect lists 1 delivery, and the connector answered 2, with the ids "1", "2"\.$/);
});

test("check 3 fails when two runs of a case answer differently", async () => {
  const report = await kit("clock");
  assertFails(report, 3, /^01-poll-first\.json, check 3: The case gave two different answers when run twice\. They differ at deliveries\[0\]\.fields\.now: /);
  assert.deepEqual(failedChecks(report), [3]);
});

test("check 4 fails when a poll with no cursor answers no cursor", async () => {
  const report = await kit("no-cursor");
  assertFails(report, 4, /^01-poll-first\.json, checks 2 and 4: The connector's poll failed: .*The answer's cursor must be text/);
  assertFails(report, 5, /^02-poll-restart\.json, check 5: The case starts from the cursor of 01-poll-first\.json, which answered none\.$/);
  assert.deepEqual(failedChecks(report), [2, 4, 5]);
});

test("check 4 fails when the cursor is not the one expect gives", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => {
      kase.expect.cursor = "9";
      return kase;
    },
  });
  const report = await kit("good", recordings);
  assertFails(report, 4, /^01-poll-first\.json, check 4: expect gives the cursor "9", and the connector answered "2"\.$/);
  assert.deepEqual(failedChecks(report), [4]);
});

test("check 4 fails when no poll case starts with no cursor", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => {
      kase.cursor = "0";
      return kase;
    },
  });
  const report = await kit("good", recordings);
  assertFails(report, 4, /^Check 4: The connector polls, and no poll case of the recordings starts with no cursor\.$/);
  assert.deepEqual(failedChecks(report), [4]);
});

test("check 5 fails when a restart gives an id of the case before it again", async () => {
  const report = await kit("repeats");
  assertFails(report, 5, /^02-poll-restart\.json, check 5: The poll from the cursor of 01-poll-first\.json gave the id "2" again, which that case gave before\.$/);
  assert.deepEqual(failedChecks(report), [2, 5]);
});

test("check 5 fails when no poll case starts from another case's cursor", async () => {
  const report = await kit("good", recordingsWith({ "02-poll-restart.json": null }));
  assertFails(report, 5, /^Check 5: The connector polls, and no poll case starts from the cursor of an earlier case\.$/);
  assert.deepEqual(failedChecks(report), [5]);
});

test("check 6 fails when the connector accepts a proof with one byte changed", async () => {
  const report = await kit("trusting");
  assertFails(report, 6, /^03-receive-labeled\.json, check 6: The connector accepted the case with one byte of its proof changed\.$/);
  assertFails(report, 6, /^04-receive-unsigned\.json, check 6: expect gives accept false, and the connector accepted the case\.$/);
  assert.deepEqual(failedChecks(report), [6]);
});

test("check 6 fails when no receive case expects acceptance", async () => {
  const report = await kit("good", recordingsWith({ "03-receive-labeled.json": null }));
  assertFails(report, 6, /^Check 6: The connector receives, and no receive case expects accept true\.$/);
  assert.deepEqual(failedChecks(report), [6]);
});

test("check 7 fails when a report skips its exchange", async () => {
  const report = await kit("silent");
  assertFails(report, 7, /^05-report-done\.json, check 7: The exchange POST \/projects\/app\/tickets\/3\/comments of the recording was never requested\.$/);
  assert.deepEqual(failedChecks(report), [7]);
});

test("check 7 fails when a report sends another body than its exchange gives", async () => {
  const report = await kit("wrong-body");
  assertFails(
    report,
    7,
    /^05-report-done\.json, check 7: The connector sent POST \/projects\/app\/tickets\/3\/comments with the body \{"text":"The run is done\."\}, and the recording expects \{"text":"The run is done\. https:\/\/example\.com\/pull\/1"\}\.$/,
  );
  assert.deepEqual(failedChecks(report), [7]);
});

test("check 7 fails when the connector lists report and no case is a report case", async () => {
  const report = await kit("good", recordingsWith({ "05-report-done.json": null }));
  assertFails(report, 7, /^Check 7: The connector reports, and no case of the recordings is a report case\.$/);
  assert.deepEqual(failedChecks(report), [7]);
});
