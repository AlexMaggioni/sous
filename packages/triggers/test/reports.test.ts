// Reports (triggers design 7 and 3.2): the part follows each run a trigger started, reads its
// events every three seconds, and tells the report target how it went, one report at a time per
// run, with retries. The tests fire a delivery through POST /triggers/fire, set the run's events
// on the stand-in engine, move the clock and tick. The recorder fixture writes down each report it
// is sent; the stand-in connector posts each report as a comment on its service's ticket.

import assert from "node:assert/strict";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Part } from "@sous-run/sdk";
import { Lanes, triggersPart } from "../src/index.js";
import { queuedAnswer } from "./helpers/engine.js";
import {
  approval,
  approved,
  blocked,
  dropped,
  fire,
  followed,
  followedRun,
  iso,
  maker,
  open,
  quiet,
  recorderFiles,
  recorderTrigger,
  runIs,
  SECRETS,
  sent,
  settled,
  status,
  T0,
  tickAt,
  TOKEN,
  until,
} from "./helpers/reports.js";
import { api, STAND_IN, startService } from "./helpers/stand-in.js";

test("a run that begins at once and ends reports started, then done with the link and the results", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    s.engine.results.set(run, [
      { name: "link", value: "https://tracker.example/pr/7" },
      { name: "notes", value: "All green." },
    ]);
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 0);
    await until("two reports", () => sent(files).length === 2);
    const [started, done] = sent(files);
    assert.equal(started!.status, "started");
    assert.equal(done!.status, "done");
    assert.equal(done!.link, "https://tracker.example/pr/7");
    assert.deepEqual(done!.results, { link: "https://tracker.example/pr/7", notes: "All green." });
    for (const one of [started!, done!]) {
      assert.equal(one.run, run);
      assert.equal(one.item, "tracker:d-1");
      assert.match(one.delivery.id, /^d-1~fire-/);
      assert.equal(one.settings.record, files.record);
      assert.equal(one.token, TOKEN);
      assert.ok(one.text.length > 0);
    }
    await dropped(s, run);
  } finally {
    await s.close();
  }
});

test("a queued run reports queued only with report.queued: true, then started when it begins", async () => {
  const told = recorderFiles();
  const plain = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("told", told, "report: { to: source, queued: true }"), recorderTrigger("plain", plain)]);
  try {
    s.engine.answer = (_start, index) => queuedAnswer(`run-${index + 1}`);
    const first = await fire(s, "told", "d-1");
    const second = await fire(s, "plain", "d-2");
    runIs(s, first, "queued", status(1, "queued"));
    runIs(s, second, "queued", status(1, "queued"));
    await tickAt(s, 0);
    await until("the queued report", () => sent(told).length === 1);
    await settled(s, first, 1);
    await settled(s, second, 1);
    await quiet();
    assert.deepEqual(sent(told).map((one) => one.status), ["queued"]);
    assert.deepEqual(sent(plain), []);
    runIs(s, first, "running", status(2, "running"));
    runIs(s, second, "running", status(2, "running"));
    await tickAt(s, 3000);
    await until("both started", () => sent(told).length === 2 && sent(plain).length === 1);
    assert.deepEqual(sent(told).map((one) => one.status), ["queued", "started"]);
    assert.deepEqual(sent(plain).map((one) => one.status), ["started"]);
  } finally {
    await s.close();
  }
});

test("a start answer that says the run waits gives the queued report before any event says so", async () => {
  const told = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("told", told, "report: { to: source, queued: true }")]);
  try {
    s.engine.answer = (_start, index) => queuedAnswer(`run-${index + 1}`);
    const run = await fire(s, "told", "d-1");
    runIs(s, run, "queued");
    await tickAt(s, 0);
    await until("the queued report", () => sent(told).length === 1);
    assert.deepEqual(sent(told).map((one) => one.status), ["queued"]);
  } finally {
    await s.close();
  }
});

test("a run that begins at once reports started while it works, before any event, and once", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "running");
    await tickAt(s, 0);
    await until("the started report", () => sent(files).length === 1);
    assert.deepEqual(sent(files).map((one) => one.status), ["started"]);
    await settled(s, run, 0);
    await quiet();
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 3000);
    await until("the done report", () => sent(files).length === 2);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
    await dropped(s, run);
  } finally {
    await s.close();
  }
});

test("waiting reports carry the approval's text, and the reason of a blocked run", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "waiting", approval(1, "review", "Merge the pull request?"), status(2, "waiting"));
    await tickAt(s, 0);
    await settled(s, run, 2);
    runIs(s, run, "blocked", approved(3, "review"), status(4, "running"), blocked(5, "The step implement was entered 3 times, its cap."), status(6, "blocked", "The step implement was entered 3 times, its cap."));
    await tickAt(s, 3000);
    await until("three reports", () => sent(files).length === 3);
    assert.deepEqual(
      sent(files).map((one) => [one.status, one.status === "started" ? "" : one.text]),
      [
        ["started", ""],
        ["waiting", "Merge the pull request?"],
        ["waiting", "The step implement was entered 3 times, its cap."],
      ],
    );
  } finally {
    await s.close();
  }
});

test("a failed run reports failed with the reason, and a stopped run reports stopped", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const failed = await fire(s, "ticket", "d-1");
    runIs(s, failed, "failed", status(1, "failed", "The remote origin did not answer."));
    await tickAt(s, 0);
    await until("two reports", () => sent(files).length === 2);
    await dropped(s, failed);
    const stopped = await fire(s, "ticket", "d-2");
    runIs(s, stopped, "stopped", status(1, "stopped", "Stopped by the person."));
    await tickAt(s, 3000);
    await until("four reports", () => sent(files).length === 4);
    await dropped(s, stopped);
    assert.deepEqual(
      sent(files).map((one) => [one.run, one.status]),
      [
        [failed, "started"],
        [failed, "failed"],
        [stopped, "started"],
        [stopped, "stopped"],
      ],
    );
    assert.equal(sent(files)[1]!.text, "The remote origin did not answer.");
  } finally {
    await s.close();
  }
});

test("a run interrupted for five minutes gives one waiting report, and its resume no second started", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "interrupted");
    for (const ms of [0, 60_000, 120_000, 299_000]) {
      await tickAt(s, ms);
      await until(`the status checked at ${ms}`, () => followedRun(s, run)?.checked === iso(ms));
      if (ms === 0) {
        // The run began at once, so its start answer gave the started report.
        await until("the started report", () => sent(files).length === 1);
        await settled(s, run, 0);
        await quiet();
      }
    }
    await tickAt(s, 299_000 + 30_000);
    await quiet();
    assert.equal(followedRun(s, run)?.checked, iso(299_000), "the status is checked no more than once a minute");
    assert.deepEqual(sent(files).map((one) => one.status), ["started"], "no waiting report before five minutes");
    await tickAt(s, 360_000);
    await until("two reports", () => sent(files).length === 2);
    await until("both sent", () => followedRun(s, run)?.reports.length === 0);
    const [started, waiting] = sent(files);
    assert.equal(started!.status, "started");
    assert.equal(waiting!.status, "waiting");
    assert.match(waiting!.text, /sous resume/);
    await tickAt(s, 420_000);
    await until("the status checked again", () => followedRun(s, run)?.checked === iso(420_000));
    runIs(s, run, "running", status(1, "running"));
    await tickAt(s, 423_000);
    await settled(s, run, 1);
    await quiet();
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "waiting"]);
  } finally {
    await s.close();
  }
});

test("a run interrupted again after its resume gives a second waiting report, though no status check saw it run", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "interrupted");
    await tickAt(s, 0);
    await until("the first status check", () => followedRun(s, run)?.checked === iso(0));
    await until("the started report", () => sent(files).length === 1);
    await settled(s, run, 0);
    await quiet();
    await tickAt(s, 300_000);
    await until("the first waiting report", () => sent(files).length === 2);
    // The recorder writes the report down before it answers, and a tick skips a run whose work is
    // under way, so the next tick waits for reports.json to show the report sent: that save is the
    // last thing the tick's work does.
    await settled(s, run, 0);
    // It resumes and is interrupted again between two status checks, so only its events say it ran.
    runIs(s, run, "interrupted", status(1, "running"));
    await tickAt(s, 303_000);
    await settled(s, run, 1);
    await tickAt(s, 360_000);
    await until("the status check after the resume", () => followedRun(s, run)?.checked === iso(360_000));
    await quiet();
    assert.equal(sent(files).length, 2, "no report before five more minutes");
    await tickAt(s, 660_000);
    await until("the second waiting report", () => sent(files).length === 3);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "waiting", "waiting"]);
  } finally {
    await s.close();
  }
});

test("a run's reports go in order while one of them is retried", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    writeFileSync(files.fail, "");
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", approval(1, "review", "Merge?"), status(2, "waiting"), approved(3, "review"), status(4, "done"));
    await tickAt(s, 0);
    await until("the first try", () => followedRun(s, run)?.reports[0]?.tries === 1);
    assert.deepEqual(followedRun(s, run)!.reports.map((one) => one.status), ["started", "waiting", "done"]);
    await tickAt(s, 5000);
    await quiet();
    assert.equal(sent(files).length, 1, "nothing goes before the retry of the report ahead of it");
    unlinkSync(files.fail);
    await tickAt(s, 10_000);
    await dropped(s, run);
    assert.deepEqual(
      sent(files).map((one) => [one.status, one.failed]),
      [
        ["started", true],
        ["started", false],
        ["waiting", false],
        ["done", false],
      ],
    );
  } finally {
    await s.close();
  }
});

test("a failed report is tried again after 10 seconds, 1, 5 and 15 minutes, then dropped, each failure logged with the secret hidden", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    writeFileSync(files.fail, "");
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    let at = 0;
    for (const [tries, wait] of [
      [1, 10_000],
      [2, 60_000],
      [3, 300_000],
      [4, 900_000],
    ] as const) {
      await tickAt(s, at);
      await until(`try ${tries}`, () => followedRun(s, run)?.reports[0]?.tries === tries);
      assert.equal(followedRun(s, run)!.reports[0]!.next, iso(at + wait));
      await tickAt(s, at + wait - 1000);
      await quiet();
      assert.equal(sent(files).length, tries, `no try before ${wait} ms`);
      at += wait;
    }
    await tickAt(s, at);
    await until("the started report dropped and the done report tried", () => {
      const first = followedRun(s, run)?.reports[0];
      return first?.status === "done" && first.tries === 1;
    });
    assert.deepEqual(
      sent(files).map((one) => one.status),
      ["started", "started", "started", "started", "started", "done"],
    );
    const errors = (await s.log()).filter((line) => line.outcome === "error");
    assert.equal(errors.length, 6);
    for (const line of errors) {
      assert.equal(line.run, run);
      assert.equal(line.trigger, "ticket");
      assert.match(String(line.why), /The service refused the token \*\*\*\./);
      assert.ok(!String(line.why).includes(TOKEN), `the secret's value is in the log: ${line.why}`);
    }
    assert.deepEqual(
      errors.map((line) => /dropped/.test(String(line.why))),
      [false, false, false, false, true, false],
    );
  } finally {
    await s.close();
  }
});

test("a report waits for a call of the same trigger, such as a poll, to end", async () => {
  const files = recorderFiles();
  const lanes = new Lanes();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)], { lanes });
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "done", status(1, "done"));
    let release = () => {};
    const poll = lanes.run(`${s.hash}-ticket`, () => new Promise<void>((done) => (release = done)));
    await tickAt(s, 0);
    await until("the events read", () => followedRun(s, run)?.read === 1);
    await quiet();
    assert.deepEqual(sent(files), [], "the report waits for the poll");
    release();
    await poll;
    await dropped(s, run);
    assert.deepEqual(sent(files).map((one) => one.status), ["started", "done"]);
  } finally {
    await s.close();
  }
});

test("report: none, and a clock trigger with no report, follow nothing, while a connector trigger reports by default", async () => {
  const quietFiles = recorderFiles();
  const loudFiles = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("quiet", quietFiles, "report: none"), recorderTrigger("loud", loudFiles), '  nightly:\n    clock: "0 3 * * *"\n    workflow: w']);
  try {
    const first = await fire(s, "quiet", "d-1");
    const answer = await s.call("POST", ["fire"], { body: { project: s.project, name: "nightly" } });
    const second = (answer.json as { run: string }).run;
    assert.ok(second);
    const loud = await fire(s, "loud", "d-3");
    for (const run of [first, second, loud]) runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 0);
    await dropped(s, loud);
    await tickAt(s, 3000);
    await quiet();
    assert.deepEqual(sent(quietFiles), []);
    assert.deepEqual(sent(loudFiles).map((one) => one.status), ["started", "done"]);
    const read = s.engine.calls.filter((call) => call.startsWith("GET"));
    assert.ok(read.length > 0);
    assert.deepEqual(
      read.filter((call) => !call.startsWith(`GET /api/v1/runs/${loud}`)),
      [],
      "only the run of the trigger that reports is read",
    );
  } finally {
    await s.close();
  }
});

test("a report to a connector of its own goes there, with that connector's settings and secrets", async () => {
  const files = recorderFiles();
  const service = await startService(["--state", join(recorderFiles().record, "..", "service.json"), "--token", SECRETS.STAND_IN_TOKEN]);
  const s = await open(triggersPart, [
    recorderTrigger("ticket", files, `report: { to: ${STAND_IN.replace(/\/$/, "")}, settings: { api: "${service.url}" }, secrets: [STAND_IN_TOKEN], link: pr_url }`),
  ]);
  try {
    const ticket = await api(service, SECRETS.STAND_IN_TOKEN, "POST", "/tickets", { title: "Fix the login page" });
    assert.equal(ticket.status, 201);
    const run = await fire(s, "ticket", "d-1", `stand-in:${ticket.json.id}`);
    s.engine.results.set(run, [{ name: "pr_url", value: "https://tracker.example/pr/9" }]);
    runIs(s, run, "done", status(1, "done"));
    await tickAt(s, 0);
    await until("the run followed", () => followedRun(s, run));
    await dropped(s, run);
    const after = await api(service, SECRETS.STAND_IN_TOKEN, "GET", `/tickets/${ticket.json.id}`);
    const comments = (after.json.comments as Array<{ text: string; actor: { name: string } }>).map((one) => one.text);
    assert.equal(comments.length, 2);
    assert.ok(comments[1]!.endsWith("\n\nhttps://tracker.example/pr/9"), comments[1]);
    assert.deepEqual(sent(files), [], "the source's connector gets no report");
  } finally {
    await s.close();
    await service.stop();
  }
});

test("a restart on the same home neither loses nor repeats a report", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  let second: Part | undefined;
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "waiting", approval(1, "review", "Merge?"), status(2, "waiting"));
    writeFileSync(files.fail, "");
    await tickAt(s, 0);
    await until("the first try", () => followedRun(s, run)?.reports[0]?.tries === 1);
    await s.part.stop();
    unlinkSync(files.fail);
    second = await maker(triggersPart)({ now: () => s.clock.now })({ url: s.engine.url, token: s.engine.token, home: s.home });
    s.clock.now = new Date(T0.getTime() + 10_000);
    await second.tick!();
    await settled(s, run, 2);
    runIs(s, run, "done", approved(3, "review"), status(4, "done"));
    s.clock.now = new Date(T0.getTime() + 13_000);
    await second.tick!();
    await dropped(s, run);
    assert.deepEqual(
      sent(files).map((one) => [one.status, one.failed]),
      [
        ["started", true],
        ["started", false],
        ["waiting", false],
        ["done", false],
      ],
    );
  } finally {
    await second?.stop();
    await s.close();
  }
});

test("stop() waits for a report under way, and a tick after it sends nothing", async () => {
  const files = recorderFiles();
  const s = await open(triggersPart, [recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "running", status(1, "running"));
    writeFileSync(files.hold, "");
    await tickAt(s, 0);
    await until("the report under way", () => sent(files).length === 1);
    let stopped = false;
    const stopping = s.part.stop().then(() => (stopped = true));
    await quiet();
    assert.equal(stopped, false, "stop() waits for the report");
    unlinkSync(files.hold);
    await stopping;
    assert.equal(followedRun(s, run)?.reports.length, 0, "the report counts as sent");
    runIs(s, run, "done", status(2, "done"));
    await tickAt(s, 3000);
    await quiet();
    assert.equal(sent(files).length, 1, "a tick after stop() sends nothing");
  } finally {
    await s.close();
  }
});
