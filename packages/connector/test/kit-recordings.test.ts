// How the kit reads a connector folder and its recordings, and how its replay server answers the
// program: a request the recording lacks, an exchange left unused, settings.api, each form of
// prove, a case that is not valid, and a folder that lacks a part.

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runKit } from "../src/kit.js";
import { GOOD_RECORDINGS, caseOf, checkOf, failedChecks, fixture, recordingsWith, tempFolder } from "./helpers/kit.js";

test("a request the recording lacks gets a 599 and fails its case with its method and path", async () => {
  const recordings = recordingsWith({
    "05-report-done.json": (kase) => {
      kase.exchanges[0].request.path = "/projects/app/tickets/4/comments";
      return kase;
    },
  });
  const report = await runKit({ folder: fixture("good"), recordings });
  const kase = caseOf(report, "05-report-done.json");
  assert.equal(kase.status, "failed");
  assert.ok(
    kase.sentences.includes(
      "05-report-done.json, check 7: The connector sent POST /projects/app/tickets/3/comments, which the recording lacks. The kit answered 599.",
    ),
    JSON.stringify(kase.sentences, null, 2),
  );
  // The tracker throws on the 599, so the report answers an error.
  assert.ok(kase.sentences.includes("05-report-done.json, check 7: The connector's report failed: The tracker answered 599 to the comment."), JSON.stringify(kase.sentences, null, 2));
  assert.deepEqual(failedChecks(report), [7]);
  assert.deepEqual(
    report.cases.filter((one) => one.status === "failed").map((one) => one.file),
    ["05-report-done.json"],
  );
});

test("an exchange the connector never requests fails its case", async () => {
  const recordings = recordingsWith({
    "01-poll-first.json": (kase) => {
      kase.exchanges.push({ request: { method: "GET", path: "/projects/app/members" }, response: { body: [] } });
      return kase;
    },
  });
  const report = await runKit({ folder: fixture("good"), recordings });
  assert.deepEqual(caseOf(report, "01-poll-first.json").sentences, [
    "01-poll-first.json, checks 2 and 4: The exchange GET /projects/app/members of the recording was never requested.",
  ]);
  assert.deepEqual(failedChecks(report), [2, 4]);
});

test("settings.api is the replay server's address, over the one the case gives", async () => {
  const first = JSON.parse(readFileSync(join(GOOD_RECORDINGS, "01-poll-first.json"), "utf8"));
  assert.equal(first.settings.api, "http://192.0.2.1:9");
  const report = await runKit({ folder: fixture("good") });
  assert.equal(caseOf(report, "01-poll-first.json").status, "passed");
});

test("the kit fills each form of prove: an HMAC in a header, the secret in a header, the secret in the query", async () => {
  const report = await runKit({ folder: fixture("prove") });
  assert.deepEqual(report.failures, []);
  assert.equal(checkOf(report, 6).status, "passed");
  assert.deepEqual(
    report.cases.map(({ file, status }) => ({ file, status })),
    ["01-sha1.json", "02-header.json", "03-query.json"].map((file) => ({ file, status: "passed" })),
  );
  for (const check of [4, 5, 7]) assert.equal(checkOf(report, check).status, "skipped");
});

test("a case that is not valid fails with its file and its key, and the others still run", async () => {
  const recordings = recordingsWith({
    "06-exchanges.json": { verb: "poll", settings: {}, secrets: {}, cursor: "3", exchanges: {}, expect: { deliveries: [] } },
    "07-not-json.json": "{ not json",
    "08-misspelled.json": { verb: "receive", headres: {}, body: {}, expect: { accept: false } },
    "09-later.json": { verb: "poll", cursor: { from: "10-missing.json" }, exchanges: [], expect: { deliveries: [] } },
  });
  const report = await runKit({ folder: fixture("good"), recordings });
  assert.deepEqual(caseOf(report, "06-exchanges.json").sentences, ['06-exchanges.json: The key "exchanges" must be a list of exchanges.']);
  assert.equal(caseOf(report, "06-exchanges.json").verb, "poll");
  const notJson = caseOf(report, "07-not-json.json");
  assert.equal(notJson.verb, "");
  assert.equal(notJson.sentences.length, 1);
  assert.match(notJson.sentences[0], /^07-not-json\.json: The file is not JSON: /);
  assert.deepEqual(caseOf(report, "08-misspelled.json").sentences, ['08-misspelled.json: The key "headres" is not part of a receive case.']);
  assert.deepEqual(caseOf(report, "09-later.json").sentences, [
    '09-later.json: The key "cursor.from" names 10-missing.json, which is not an earlier poll case of the recordings.',
  ]);
  assert.equal(report.ok, false);
  assert.equal(report.failures.length, 4, JSON.stringify(report.failures, null, 2));
  assert.deepEqual(failedChecks(report), []);
  for (const file of ["01-poll-first.json", "02-poll-restart.json", "03-receive-labeled.json", "04-receive-unsigned.json", "05-report-done.json"]) {
    assert.equal(caseOf(report, file).status, "passed");
  }
});

test("a missing folder is a failure with its sentence", async () => {
  const folder = join(tempFolder(), "gone");
  const report = await runKit({ folder });
  assert.equal(report.ok, false);
  assert.deepEqual(report.failures, [`The folder ${folder} does not exist.`]);
  assert.deepEqual(report.cases, []);
});

test("a folder whose package.json names no entry is a failure with its sentence", async () => {
  const folder = tempFolder();
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "nothing" }));
  const report = await runKit({ folder });
  assert.deepEqual(report.failures, [`The package.json of ${folder} has no sousConnector field that names the program's entry.`]);
});

test("an entry that is not a file is a failure with its sentence", async () => {
  const folder = tempFolder();
  writeFileSync(join(folder, "package.json"), JSON.stringify({ sousConnector: "dist/main.js" }));
  mkdirSync(join(folder, "recordings"));
  const report = await runKit({ folder });
  assert.deepEqual(report.failures, [`The entry dist/main.js, which sousConnector names, is not a file in ${folder}.`]);
});

test("a missing recordings folder is a failure with its sentence, and describe still runs", async () => {
  const recordings = join(tempFolder(), "none");
  const report = await runKit({ folder: fixture("good"), recordings });
  assert.ok(report.failures.includes(`The recordings folder ${recordings} does not exist.`), JSON.stringify(report.failures, null, 2));
  assert.equal(checkOf(report, 1).status, "passed");
  assert.deepEqual(report.cases, []);
});
