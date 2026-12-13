// Reports (triggers design 7 and 3.2): the part follows each run a trigger started, reads its
// events every three seconds, and tells the report target how it went, one report at a time per
// run, with retries. The tests fire a delivery through POST /triggers/fire, set the run's events
// on the stand-in engine, move the clock and tick. The recorder fixture writes down each report it
// is sent; the stand-in connector posts each report as a comment on its service's ticket.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Part } from "@sous-run/sdk";
import { Lanes, triggersPart, type TriggersOptions } from "../src/index.js";
import { setup, type Setup } from "./helpers/part.js";
import { api, STAND_IN, startService } from "./helpers/stand-in.js";

const RECORDER = fileURLToPath(new URL("./fixtures/recorder", import.meta.url));
const T0 = new Date("2027-01-04T10:00:00.000Z");
const TOKEN = "tok-3141";
const SECRETS = { RECORDER_TOKEN: TOKEN, STAND_IN_TOKEN: "stand-in-token" };

const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

/** The files the recorder works with: where it writes, and the two files that make it fail or wait. */
function recorderFiles() {
  const dir = mkdtempSync(join(tmpdir(), "sous-reports-"));
  folders.push(dir);
  return { record: join(dir, "record.jsonl"), fail: join(dir, "fail"), hold: join(dir, "hold") };
}

type Files = ReturnType<typeof recorderFiles>;

/** A connector trigger named `name` on the recorder, with its files as settings and more lines. */
function recorderTrigger(name: string, files: Files, ...more: string[]): string {
  return [
    `  ${name}:`,
    `    connector: ${RECORDER}`,
    `    settings: { record: "${files.record}", fail: "${files.fail}", hold: "${files.hold}" }`,
    "    secrets: [RECORDER_TOKEN]",
    "    workflow: w",
    ...more.map((line) => `    ${line}`),
  ].join("\n");
}

/** The part's factory, with the test's secrets and any other option. */
const maker =
  (more: TriggersOptions = {}) =>
  (options: TriggersOptions = {}) =>
    triggersPart({ secrets: () => SECRETS, ...more, ...options });

/** The part on a project whose file has these triggers. */
function open(triggers: string[], more: TriggersOptions = {}): Promise<Setup> {
  return setup(maker(more), `triggers:\n${triggers.join("\n")}\n`, T0);
}

/** A delivery given whole to a fire. */
const delivery = (id: string, item = `tracker:${id}`) => ({
  id,
  source: "tracker",
  kind: "labeled",
  item,
  title: `Ticket ${id}`,
  at: "2027-01-04T09:59:00.000Z",
  fields: { label: "sous" },
  raw: { id },
});

/** Fires the trigger with a delivery, and gives the run it started. */
async function fire(s: Setup, name: string, id: string, item?: string): Promise<string> {
  const answer = await s.call("POST", ["fire"], { body: { project: s.project, name, delivery: delivery(id, item) } });
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  const line = answer.json as { outcome: string; run?: string };
  assert.ok(line.run, `the fire started no run: ${JSON.stringify(line)}`);
  return line.run;
}

/** The root status event `seq` of a run. */
const status = (seq: number, value: string, reason?: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "status" as const, status: value, ...(reason ? { reason } : {}) });
const approval = (seq: number, entry: string, text: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "approval" as const, entry, text, exits: ["yes", "no"], inputs: [] });
const approved = (seq: number, entry: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "approved" as const, entry, exit: "yes" });
const blocked = (seq: number, reason: string) => ({ seq, at: T0.toISOString(), frame: "", kind: "blocked" as const, entry: "implement", reason });

/** Sets a run's status and adds events to it on the stand-in engine. */
function runIs(s: Setup, run: string, now: string, ...events: Array<{ seq: number }>): void {
  s.engine.statuses.set(run, now);
  s.engine.events.set(run, [...(s.engine.events.get(run) ?? []), ...(events as never[])]);
}

interface Sent {
  status: string;
  text: string;
  run: string;
  item?: string;
  link?: string;
  results: Record<string, string>;
  settings: Record<string, unknown>;
  delivery: { id: string };
  token?: string;
  failed: boolean;
}

/** The reports the recorder was sent, in order. */
function sent(files: Files): Sent[] {
  if (!existsSync(files.record)) return [];
  return readFileSync(files.record, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Sent);
}

interface Followed {
  run: string;
  read: number;
  readAt?: string;
  checked?: string;
  reports: Array<{ status: string; tries: number; next?: string }>;
}

/** The runs reports.json follows. */
function followed(s: Setup): Followed[] {
  const path = join(s.home, "triggers", "reports.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { runs: Followed[] }).runs : [];
}

const followedRun = (s: Setup, run: string) => followed(s).find((one) => one.run === run);

/** Waits until `check` gives a value that is not false or undefined, and gives it. */
async function until<T>(what: string, check: () => T | false | undefined | Promise<T | false | undefined>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value !== false && value !== undefined) return value;
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 15));
  }
}

/** Waits a little in real time, so work the part should not do has had the time to show. */
const quiet = () => new Promise((done) => setTimeout(done, 300));

/** Moves the clock to `ms` after T0 and ticks. */
async function tickAt(s: Setup, ms: number): Promise<void> {
  s.clock.now = new Date(T0.getTime() + ms);
  await s.part.tick!();
}

/** Waits until the part has read the run's events up to `seq` and sent or dropped every report. */
async function settled(s: Setup, run: string, seq: number): Promise<void> {
  await until(`run ${run} read to ${seq} with nothing to send`, () => {
    const one = followedRun(s, run);
    return one === undefined || (one.read >= seq && one.reports.length === 0);
  });
}

/** Waits until the run is no longer in reports.json. */
const dropped = (s: Setup, run: string) => until(`run ${run} out of reports.json`, () => followedRun(s, run) === undefined);

const iso = (ms: number) => new Date(T0.getTime() + ms).toISOString();

test("a run that begins at once and ends reports started, then done with the link and the results", async () => {
  const files = recorderFiles();
  const s = await open([recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    s.engine.results.set(run, { link: "https://tracker.example/pr/7", notes: "All green." });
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
  const s = await open([recorderTrigger("told", told, "report: { to: source, queued: true }"), recorderTrigger("plain", plain)]);
  try {
    s.engine.answer = (_start, index) => ({ status: 201, json: { id: `run-${index + 1}`, status: "queued" } });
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

test("waiting reports carry the approval's text, and the reason of a blocked run", async () => {
  const files = recorderFiles();
  const s = await open([recorderTrigger("ticket", files)]);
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
  const s = await open([recorderTrigger("ticket", files)]);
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
  const s = await open([recorderTrigger("ticket", files)]);
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "interrupted");
    for (const ms of [0, 60_000, 120_000, 299_000]) {
      await tickAt(s, ms);
      await until(`the status checked at ${ms}`, () => followedRun(s, run)?.checked === iso(ms));
    }
    await tickAt(s, 299_000 + 30_000);
    await quiet();
    assert.equal(followedRun(s, run)?.checked, iso(299_000), "the status is checked no more than once a minute");
    assert.deepEqual(sent(files), [], "no report before five minutes");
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

test("a run's reports go in order while one of them is retried", async () => {
  const files = recorderFiles();
  const s = await open([recorderTrigger("ticket", files)]);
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
  const s = await open([recorderTrigger("ticket", files)]);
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
  const s = await open([recorderTrigger("ticket", files)], { lanes });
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
  const s = await open([recorderTrigger("quiet", quietFiles, "report: none"), recorderTrigger("loud", loudFiles), '  nightly:\n    clock: "0 3 * * *"\n    workflow: w']);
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
  const s = await open([
    recorderTrigger("ticket", files, `report: { to: ${STAND_IN.replace(/\/$/, "")}, settings: { api: "${service.url}" }, secrets: [STAND_IN_TOKEN], link: pr_url }`),
  ]);
  try {
    const ticket = await api(service, SECRETS.STAND_IN_TOKEN, "POST", "/tickets", { title: "Fix the login page" });
    assert.equal(ticket.status, 201);
    const run = await fire(s, "ticket", "d-1", `stand-in:${ticket.json.id}`);
    s.engine.results.set(run, { pr_url: "https://tracker.example/pr/9" });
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
  const s = await open([recorderTrigger("ticket", files)]);
  let second: Part | undefined;
  try {
    const run = await fire(s, "ticket", "d-1");
    runIs(s, run, "waiting", approval(1, "review", "Merge?"), status(2, "waiting"));
    writeFileSync(files.fail, "");
    await tickAt(s, 0);
    await until("the first try", () => followedRun(s, run)?.reports[0]?.tries === 1);
    await s.part.stop();
    unlinkSync(files.fail);
    second = await maker()({ now: () => s.clock.now })({ url: s.engine.url, token: s.engine.token, home: s.home });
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
  const s = await open([recorderTrigger("ticket", files)]);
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
