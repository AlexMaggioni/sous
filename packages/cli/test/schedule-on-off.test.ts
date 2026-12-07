// sous schedule on and off: the entry they write in <home>/schedule-state.json under the lock, the
// hash of the on: block, the names they refuse, the file problems they print as sous check does, a
// schedule-state.json they cannot read, the awake notice, and the store's lockFile, readState and
// writeState that they write through.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lockFile, readState, writeState } from "../src/store.js";
import { entries, hashOf, local, nextStep, NOTICE, stateFile, tokyo, type Entry } from "./helpers/schedules.js";
import { world, type SousResult } from "./helpers/world.js";

const WRONG_WORD = "sous: sous schedule takes on <workflow>, off <workflow>, or nothing.";

/** A workflow with `on` as its on: block lines, one member, and the input label. */
function scout(...on: string[]): string {
  return ["---", "inputs:", "  label: { default: bug }", ...on, "team:", "  scout:", "    to: [done]", "---", "Look for {{label}} tickets.", ""].join("\n");
}

const HOURLY = ["on:", '  schedule: "0 * * * *"'];

/** The start of the hour after `ms`, which "0 * * * *" matches next. */
const nextHour = (ms: number) => nextStep(ms, 3_600_000);

function ok(result: SousResult): void {
  assert.equal(result.code, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
}

test("sous help lists sous schedule and still fits one screen", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  ok(help);
  assert.match(help.stdout, /^ {2}sous schedule \[on\|off <workflow>\] \[--json\] /m);
  assert.match(help.stdout, /^ {2}sous run \[--team a,b\] "<prompt>" /m);
  const lines = help.stdout.trimEnd().split("\n");
  assert.ok(lines.length <= 24, `help has ${lines.length} lines`);
  assert.ok(lines.every((line) => line.length <= 100), "no line is wider than 100 columns");
});

test("sous schedule on writes the entry, says when it runs next, and gives the awake notice", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY, "  inputs: { label: bug }"));
  const before = Date.now();
  const on = await w.sous("schedule", "on", "scout");
  const after = Date.now();
  ok(on);
  const said = (ms: number) => `The schedule of scout is on in ${w.projectDir}. It runs next at ${local(nextHour(ms))}.\n${NOTICE}\n`;
  assert.ok([said(before), said(after)].includes(on.stdout), on.stdout);
  const [entry, ...more] = entries(w);
  assert.equal(more.length, 0);
  assert.equal(entry!.project, w.projectDir);
  assert.equal(entry!.workflow, "scout");
  assert.equal(entry!.on, true);
  assert.equal(entry!.hash, hashOf({ schedule: "0 * * * *", inputs: { label: "bug" }, handsOff: false }));
  const since = Date.parse(entry!.since);
  assert.ok(since >= before - 1000 && since <= after, `since ${entry!.since} is when it was turned on`);
  assert.equal(entry!.since, new Date(since).toISOString());
  assert.equal(entry!.handled, new Date(Math.floor(since / 60_000) * 60_000).toISOString(), "handled is the start of the minute it was turned on");
});

test("sous schedule on works on a fresh SOUS_HOME that has no folder yet", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  const home = join(w.dir, "fresh", "home");
  const on = await w.sousWith({ env: { SOUS_HOME: home } }, "schedule", "on", "scout");
  ok(on);
  const file = JSON.parse(readFileSync(join(home, "schedule-state.json"), "utf8")) as { schedules: Entry[] };
  assert.deepEqual(
    file.schedules.map((e) => [e.project, e.workflow, e.on]),
    [[w.projectDir, "scout", true]],
  );
});

test("sous schedule on finds a workflow in the home's workflows by its name", async (t) => {
  const w = tokyo(t);
  mkdirSync(join(w.home, "workflows"), { recursive: true });
  writeFileSync(join(w.home, "workflows", "digest.md"), scout(...HOURLY));
  ok(await w.sous("schedule", "on", "digest"));
  assert.deepEqual(
    entries(w).map((e) => [e.project, e.workflow, e.on]),
    [[w.projectDir, "digest", true]],
  );
});

test("two sous schedule on at once give one entry, and two workflows at once give both", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  w.workflow("digest", scout("on:", '  schedule: "30 9 * * *"'));
  const same = await Promise.all([w.sous("schedule", "on", "scout"), w.sous("schedule", "on", "scout")]);
  for (const result of same) ok(result);
  assert.deepEqual(
    entries(w).map((e) => e.workflow),
    ["scout"],
  );
  const both = await Promise.all([w.sous("schedule", "off", "scout"), w.sous("schedule", "on", "digest")]);
  for (const result of both) ok(result);
  assert.deepEqual(
    entries(w)
      .map((e) => [e.workflow, e.on])
      .sort(),
    [
      ["digest", true],
      ["scout", false],
    ],
  );
});

test("sous schedule on again with the same block changes nothing, also when only its spelling changed", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout("on:", '  schedule: "0 * * * *"', "  inputs: { count: 3 }").replace("label: { default: bug }", "label: { default: bug }\n  count: {}"));
  ok(await w.sous("schedule", "on", "scout"));
  const first = readFileSync(stateFile(w), "utf8");
  ok(await w.sous("schedule", "on", "scout"));
  assert.equal(readFileSync(stateFile(w), "utf8"), first, "a second on leaves the file as it was");
  // The same values, spelled another way: a comment, other spacing, hands_off false and "3" for 3.
  w.workflow(
    "scout",
    scout("on:  # when it runs", '  schedule:   "0 * * * *"', "  hands_off: false", '  inputs: { count: "3" }').replace("label: { default: bug }", "label: { default: bug }\n  count: {}"),
  );
  ok(await w.sous("schedule", "on", "scout"));
  assert.equal(readFileSync(stateFile(w), "utf8"), first, "the hash is of the block's values, not its text");
});

test("sous schedule on after off, with the same block, turns the entry on with a new since and handled", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  ok(await w.sous("schedule", "on", "scout"));
  ok(await w.sous("schedule", "off", "scout"));
  // An old since and handled, so a code that kept them would show.
  const [off] = entries(w);
  writeFileSync(stateFile(w), JSON.stringify({ schedules: [{ ...off!, since: "2026-12-01T00:00:00.000Z", handled: "2026-12-01T00:00:00.000Z" }] }));
  const before = Date.now();
  ok(await w.sous("schedule", "on", "scout"));
  const after = Date.now();
  const [entry, ...more] = entries(w);
  assert.equal(more.length, 0);
  assert.equal(entry!.on, true);
  assert.equal(entry!.hash, off!.hash);
  const since = Date.parse(entry!.since);
  assert.ok(since >= before - 1000 && since <= after, `since ${entry!.since} is when it was turned on again`);
  assert.equal(entry!.handled, new Date(Math.floor(since / 60_000) * 60_000).toISOString(), "handled is the start of the minute of the new since");
});

test("sous schedule on with a changed block writes the new hash and since, and keeps the last run and the skips", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  const skips = [{ at: "2026-12-06T07:00:12.000Z", minute: "2026-12-06T07:00:00.000Z", reason: "Its last run 20261206-150000-ab12 is running." }];
  writeFileSync(
    stateFile(w),
    JSON.stringify({
      schedules: [{ project: w.projectDir, workflow: "scout", on: true, hash: "old", since: "2026-12-01T00:00:00.000Z", handled: "2026-12-06T07:00:00.000Z", lastRun: "20261206-150000-ab12", skips }],
    }),
  );
  ok(await w.sous("schedule", "on", "scout"));
  const [entry] = entries(w);
  assert.equal(entry!.hash, hashOf({ schedule: "0 * * * *", inputs: {}, handsOff: false }));
  assert.notEqual(entry!.since, "2026-12-01T00:00:00.000Z");
  assert.equal(entry!.handled, new Date(Math.floor(Date.parse(entry!.since) / 60_000) * 60_000).toISOString(), "handled is the start of the minute of the new since");
  assert.equal(entry!.lastRun, "20261206-150000-ab12");
  assert.deepEqual(entry!.skips, skips);
});

test("sous schedule off sets on to false and keeps the rest, and says so with or without an entry", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  const off = `The schedule of scout is off in ${w.projectDir}.\n`;
  const none = await w.sous("schedule", "off", "scout");
  ok(none);
  assert.equal(none.stdout, off);
  ok(await w.sous("schedule", "on", "scout"));
  const [was] = entries(w);
  const first = await w.sous("schedule", "off", "scout");
  ok(first);
  assert.equal(first.stdout, off);
  assert.deepEqual(entries(w), [{ ...was!, on: false }]);
  const text = readFileSync(stateFile(w), "utf8");
  const again = await w.sous("schedule", "off", "scout");
  ok(again);
  assert.equal(again.stdout, off);
  assert.equal(readFileSync(stateFile(w), "utf8"), text, "a second off leaves the file as it was");
});

test("sous schedule on and off take a name, never a path", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  for (const [word, name] of [
    ["on", ".sous/workflows/scout.md"],
    ["on", "scout.md"],
    ["on", "a/scout"],
    ["off", "scout.md"],
  ] as const) {
    const result = await w.sous("schedule", word, name);
    assert.equal(result.code, 2, `${word} ${name}`);
    assert.equal(result.stderr, `sous: sous schedule ${word} takes a workflow's name, such as triager, not a path.\n`);
  }
  assert.equal(existsSync(stateFile(w)), false);
});

test("sous schedule on with no such workflow exits 2", async (t) => {
  const w = tokyo(t);
  const result = await w.sous("schedule", "on", "nope");
  assert.equal(result.code, 2);
  assert.equal(result.stderr, `sous: No workflow nope in ${w.projectDir} or in ${join(w.home, "workflows")}.\n`);
});

test("sous schedule on prints a file's problems as sous check does, and exits 1", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout("on:", '  schedule: "0 24 * * *"', "  hands_off: maybe").replace("Look for", "Look for {{nothing}} and"));
  const check = await w.sous("check", "scout");
  assert.equal(check.code, 1);
  const on = await w.sous("schedule", "on", "scout");
  assert.equal(on.code, 1);
  assert.equal(on.stdout, check.stdout);
  assert.match(on.stdout, /has 2 problems:/);
  assert.equal(existsSync(stateFile(w)), false);
});

test("sous schedule on --json gives a file's problems on stderr, so stdout holds no text but JSON", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout("on:", '  schedule: "0 24 * * *"', "  hands_off: maybe"));
  const check = await w.sous("check", "scout");
  const on = await w.sous("schedule", "on", "scout", "--json");
  assert.equal(on.code, 1);
  assert.equal(on.stdout, "");
  assert.equal(on.stderr, `sous: ${check.stdout}`);
  assert.equal(existsSync(stateFile(w)), false);
});

test("sous schedule on and off keep the other top-level keys of schedule-state.json", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  writeFileSync(stateFile(w), JSON.stringify({ schedules: [], note: { kept: true } }));
  ok(await w.sous("schedule", "on", "scout"));
  assert.deepEqual(JSON.parse(readFileSync(stateFile(w), "utf8")).note, { kept: true }, "on keeps it");
  ok(await w.sous("schedule", "off", "scout"));
  assert.deepEqual(JSON.parse(readFileSync(stateFile(w), "utf8")).note, { kept: true }, "off keeps it");
});

test("sous schedule on for a file with no on: block exits 1", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout());
  const result = await w.sous("schedule", "on", "scout");
  assert.equal(result.code, 1);
  assert.equal(result.stderr, "sous: scout has no on: block, so it has no schedule.\n");
  assert.equal(existsSync(stateFile(w)), false);
});

test("sous schedule on for a file with a required input and no on: block says it has no on: block", async (t) => {
  const w = tokyo(t);
  const ticket = ["---", "inputs:", "  ticket: { required: true }", "team:", "  scout:", "    to: [done]", "---", "Work on {{ticket}}.", ""].join("\n");
  w.workflow("ticket", ticket);
  // The missing input is a problem of binding, which a run has, and not of the file (DESIGN step 2).
  const plain = await w.sous("schedule", "on", "ticket");
  assert.equal(plain.code, 1);
  assert.equal(plain.stdout, "");
  assert.equal(plain.stderr, "sous: ticket has no on: block, so it has no schedule.\n");
  const json = await w.sous("schedule", "on", "ticket", "--json");
  assert.equal(json.code, 1);
  assert.equal(json.stdout, "");
  assert.equal(json.stderr, "sous: ticket has no on: block, so it has no schedule.\n");
  assert.equal(existsSync(stateFile(w)), false);
});

test("a schedule-state.json that does not parse or has the wrong shape stops on and off, and stays as it is", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  for (const text of ["{ not json", JSON.stringify({ schedules: {} }), JSON.stringify({ schedules: [{ project: 1 }] }), "[]"]) {
    writeFileSync(stateFile(w), text);
    for (const word of ["on", "off"]) {
      const result = await w.sous("schedule", word, "scout");
      assert.equal(result.code, 1, `${word} with ${text}`);
      assert.ok(result.stderr.startsWith(`sous: ${stateFile(w)} cannot be read: `), result.stderr);
      assert.ok(result.stderr.endsWith(".\n"), result.stderr);
      assert.equal(readFileSync(stateFile(w), "utf8"), text);
    }
  }
});

test("sous schedule with another word, or on with no name, exits 2", async (t) => {
  const w = tokyo(t);
  for (const args of [["start", "scout"], ["on"], ["off"], ["on", "a", "b"]]) {
    const result = await w.sous("schedule", ...args);
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stderr, `${WRONG_WORD}\n`);
  }
});

test("sous schedule on and off with --json print the entry as the list shows it", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  const file = join(w.projectDir, ".sous", "workflows", "scout.md");
  const before = Date.now();
  const on = await w.sous("schedule", "on", "scout", "--json");
  const after = Date.now();
  ok(on);
  const shown = JSON.parse(on.stdout) as Record<string, unknown>;
  assert.ok([before, after].map((ms) => new Date(nextHour(ms)).toISOString()).includes(shown.next as string), on.stdout);
  assert.deepEqual(shown, { project: w.projectDir, workflow: "scout", file, cron: "0 * * * *", state: "on", next: shown.next });
  const off = await w.sous("schedule", "off", "scout", "--json");
  ok(off);
  assert.deepEqual(JSON.parse(off.stdout), { project: w.projectDir, workflow: "scout", file, cron: "0 * * * *", state: "off" });
});

test("sous schedule on gives the awake notice only when serve.json has no beat from the last 90 seconds", async (t) => {
  const w = tokyo(t);
  w.workflow("scout", scout(...HOURLY));
  const beat = (secondsAgo: number) =>
    writeFileSync(join(w.home, "serve.json"), JSON.stringify({ pid: 4242, url: "http://127.0.0.1:4318", beat: new Date(Date.now() - secondsAgo * 1000).toISOString() }));
  beat(10);
  const awake = await w.sous("schedule", "on", "scout");
  ok(awake);
  assert.doesNotMatch(awake.stdout, /Nothing fires schedules now/);
  beat(120);
  const asleep = await w.sous("schedule", "on", "scout");
  ok(asleep);
  assert.ok(asleep.stdout.endsWith(`\n${NOTICE}\n`), asleep.stdout);
  const json = await w.sous("schedule", "on", "scout", "--json");
  ok(json);
  assert.doesNotMatch(json.stdout, /Nothing fires schedules now/);
});

test("lockFile and writeState make the missing parent folder, and readState gives undefined for no file", (t) => {
  const root = mkdtempSync(join(tmpdir(), "sous-state-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  assert.equal(readState(join(home, "schedule-state.json")), undefined);
  const got = lockFile(join(home, "schedules.lock"), "the schedules", () => {
    writeState(join(home, "schedule-state.json"), { schedules: [] });
    return 7;
  });
  assert.equal(got, 7);
  assert.deepEqual(readState(join(home, "schedule-state.json")), { schedules: [] });
  assert.equal(existsSync(join(home, "schedules.lock")), false, "the lock is let go");
  const deep = join(root, "a", "b", "state.json");
  writeState(deep, { n: 1 });
  assert.deepEqual(readState(deep), { n: 1 });
});
