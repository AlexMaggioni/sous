// sous _round --at: one round on a given clock, in a process of its own, with the real start that
// main.ts builds. A schedule that is on fires once for the last cron minute that came, as sous run
// of its workflow with the on: block's inputs and flags, and the run carries the schedule's mark.
// A schedule never turned on, or turned off, fires nothing. A file problem outside the block is a
// skip whose reason names it once. A wrong call exits 2, and a limited member may not call it.
//
// sous schedule on reads the real clock, so each test reads handled back from schedule-state.json
// and adds to it. The world runs in Tokyo time, which has whole hours, so the cron minutes are
// known.

import assert from "node:assert/strict";
import { chmodSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { listRuns } from "../src/store.js";
import { entries, HOUR, local, MINUTE, nextStep, ok, roundAt, tokyo, turnOn } from "./helpers/schedules.js";
import { handoff, recordOf, runToEnd, type World } from "./helpers/world.js";

const HOURLY = ["on:", '  schedule: "0 * * * *"'];
const iso = (ms: number) => new Date(ms).toISOString();

/** The ids of the runs in the world's home. */
const runs = (w: World) => listRuns(homePaths(w.home));

/** A workflow in the project's folder with `head` before its team, one member scout, and `brief`. */
function flow(head: string[], brief = "Look for {{label}} tickets."): string {
  return ["---", "place: folder", ...head, "team:", "  scout:", "    to: [done]", "---", brief, ""].join("\n");
}

/** Rules under which every turn hands to done at once. */
const FINISH = [{ calls: [handoff("Found none.", "done")], answer: "Done." }];

const USAGE = "sous: sous _round takes --at <ISO time>.\n";

test("a schedule never turned on fires nothing, a day ahead", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow(["inputs:", "  label: { default: bug }", ...HOURLY]));
  assert.deepEqual(await roundAt(w, Date.now() + 24 * HOUR), []);
  assert.deepEqual(runs(w), []);
});

test("a schedule turned on and then off fires nothing, a day ahead", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow(["inputs:", "  label: { default: bug }", ...HOURLY]));
  const handled = await turnOn(w, "scout");
  ok(await w.sous("schedule", "off", "scout"));
  assert.deepEqual(await roundAt(w, handled + 24 * HOUR), []);
  assert.deepEqual(runs(w), []);
});

test("a fired run has the block's inputs and hands_off, and the schedule's mark in its record and in sous status", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow(["inputs:", "  label: { default: feature }", "on:", '  schedule: "*/15 * * * *"', "  inputs: { label: bug }", "  hands_off: true"]));
  const handled = await turnOn(w, "scout");
  const minute = nextStep(handled, 15 * MINUTE);

  const ids = await roundAt(w, handled + 15 * MINUTE);
  assert.equal(ids.length, 1, `one run fired: ${ids.join(", ")}`);
  const id = ids[0]!;
  assert.deepEqual(runs(w), [id]);
  const record = recordOf(w, id);
  assert.equal(record.inputs.label, "bug");
  assert.equal(record.handsOff, true);
  assert.equal(record.workflow?.name, "scout");
  const mark = { project: realpathSync(w.projectDir), workflow: "scout", minute: iso(minute) };
  assert.deepEqual(record.schedule, mark);
  assert.equal(entries(w)[0]!.lastRun, id);

  const status = await w.sous("status", id);
  ok(status);
  assert.equal(status.stdout.split("\n")[1], `Started by the schedule of scout at ${local(minute)}.`);
  const json = await w.sous("status", id, "--json");
  ok(json);
  assert.deepEqual((JSON.parse(json.stdout) as { schedule?: unknown }).schedule, mark);
});

test("a round after several cron minutes fires once, for the last one, and the same minute never fires again", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow(["inputs:", "  label: { default: bug }", ...HOURLY]));
  const handled = await turnOn(w, "scout");
  const at = handled + 3 * HOUR + 20 * MINUTE;

  // A round at the time it was turned on finds no cron minute after handled, so it fires nothing.
  assert.deepEqual(await roundAt(w, handled), [], "the time it was turned on");
  assert.deepEqual(runs(w), []);

  const ids = await roundAt(w, at);
  assert.equal(ids.length, 1, `one run fired: ${ids.join(", ")}`);
  assert.deepEqual(runs(w), ids);
  assert.equal(recordOf(w, ids[0]!).schedule?.minute, iso(Math.floor(at / HOUR) * HOUR), "the last top of the hour");

  assert.deepEqual(await roundAt(w, at), [], "the same time again");
  // The same minute in Tokyo's own offset. Read as UTC, it would be nine hours later and fire.
  const offset = await w.sous("_round", "--at", `${local(at).replace(" ", "T")}+09:00`);
  ok(offset);
  assert.equal(offset.stdout, "", "the same minute, written with +09:00");
  assert.deepEqual(runs(w), ids);
});

test("on.overseer adds that agent as the fired run's overseer", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.agent("lead", "You oversee the team and answer its questions.\n");
  w.workflow("scout", flow(["inputs:", "  label: { default: bug }", ...HOURLY, "  overseer: lead"]));
  const handled = await turnOn(w, "scout");

  const ids = await roundAt(w, nextStep(handled, HOUR));
  assert.equal(ids.length, 1, `one run fired: ${ids.join(", ")}`);
  const record = recordOf(w, ids[0]!);
  assert.equal(record.overseer, "overseer");
  assert.equal(record.team.members.overseer?.agent, "lead");
});

test("_round's git hooks never see the member's marker, so a fired run is the person's", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("plain", flow([], "Plain."));
  const { id } = await runToEnd(w, "plain");
  // No place: line, so the run starts in a worktree and git runs the post-checkout hook.
  w.workflow("scout", ["---", ...HOURLY, "team:", "  scout:", "    to: [done]", "---", "Look.", ""].join("\n"));
  const seen = join(w.dir, "hook.txt");
  const hook = join(w.projectDir, ".git", "hooks", "post-checkout");
  writeFileSync(hook, `#!/bin/sh\necho "\${SOUS_MEMBER-unset}" >> ${JSON.stringify(seen)}\n`);
  chmodSync(hook, 0o755);
  const handled = await turnOn(w, "scout");

  const r = await w.sousWith({ env: { SOUS_MEMBER: "scout", SOUS_RUN_ID: id } }, "_round", "--at", iso(nextStep(handled, HOUR)));
  ok(r);
  assert.equal(r.stdout.trim().split("\n").length, 1, r.stdout);
  assert.equal(readFileSync(seen, "utf8").trim(), "unset");
});

test("a round started in another folder with a relative SOUS_HOME fires a run whose worker finds the home", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow(["inputs:", "  label: { default: bug }", ...HOURLY]));
  const handled = await turnOn(w, "scout");

  // The worker starts in the project, so a home relative to the world's folder would point nowhere.
  const r = await w.sousWith({ env: { SOUS_HOME: relative(w.dir, w.home) }, cwd: w.dir }, "_round", "--at", iso(nextStep(handled, HOUR)));
  ok(r);
  const [id] = r.stdout.split("\n").filter(Boolean);
  assert.ok(id, r.stdout + r.stderr);
  const waited = await w.sous("wait", id);
  assert.equal(waited.code, 0, waited.stdout + waited.stderr);
  assert.equal(recordOf(w, id).status, "done");
});

test("an input named team in on.inputs is the workflow's input, never the --team flag", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("crew", flow(["inputs:", "  team: { required: true }", ...HOURLY, "  inputs: { team: red }"], "Work for the {{team}} team."));
  const handled = await turnOn(w, "crew");

  const ids = await roundAt(w, nextStep(handled, HOUR));
  assert.equal(ids.length, 1, `one run fired: ${ids.join(", ")}`);
  const record = recordOf(w, ids[0]!);
  assert.equal(record.workflow?.name, "crew");
  assert.equal(record.inputs.team, "red");
  assert.deepEqual(Object.keys(record.team.members), ["scout"]);
});

test("a required input added outside the block is a skip whose reason names it once, with no file path", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("scout", flow([...HOURLY], "Look for tickets."));
  const handled = await turnOn(w, "scout");
  w.workflow("scout", flow(["inputs:", "  label: { required: true }", ...HOURLY], "Look for tickets."));
  const minute = nextStep(handled, HOUR);

  assert.deepEqual(await roundAt(w, minute), []);
  assert.deepEqual(runs(w), []);
  const skips = entries(w)[0]!.skips ?? [];
  assert.equal(skips.length, 1, JSON.stringify(skips));
  const { reason } = skips[0]!;
  assert.equal(skips[0]!.minute, iso(minute));
  assert.match(reason, /^The run could not start: /);
  assert.equal(reason.split("The input label is required").length - 1, 1, reason);
  assert.ok(!reason.includes(w.projectDir) && !reason.includes(".md"), `no file path: ${reason}`);
  assert.ok(!reason.includes("\n"), `one line: ${reason}`);
});

test("sous _round with no --at, or a time it cannot read, exits 2 with its usage line, and the help leaves it out", async (t) => {
  const w = tokyo(t);
  // Date reads 1 as the year 2001, a date with no time as midnight UTC, and 02-31 as a day in March.
  const loose = ["1", "2026-12-06", "2026-12-06T15:00", "2026-02-31T00:00Z", "2026-12-06 15:00Z"];
  for (const args of [[], ["--at", "nonsense"], ["--at", ""], ...loose.map((at) => ["--at", at])]) {
    const result = await w.sous("_round", ...args);
    assert.equal(result.code, 2, `sous _round ${args.join(" ")}\n${result.stdout}${result.stderr}`);
    assert.equal(result.stderr, USAGE);
    assert.equal(result.stdout, "");
  }
  const help = await w.sous("help");
  ok(help);
  assert.doesNotMatch(help.stdout, /_round/);
});

test("a limited member that calls sous _round is refused with exit 2", async (t) => {
  const w = tokyo(t);
  w.rules(FINISH);
  w.workflow("guard", ["---", "place: folder", "team:", "  scout:", "    sous: [run]", "    to: [done]", "---", "Guard the tickets.", ""].join("\n"));
  const { id, status } = await runToEnd(w, "guard");
  assert.equal(status, "done");
  const result = await w.sousWith({ env: { SOUS_MEMBER: "scout", SOUS_RUN_ID: id } }, "_round", "--at", new Date().toISOString());
  assert.equal(result.code, 2, result.stdout + result.stderr);
  assert.equal(result.stderr, "sous: The member scout may call sous run. sous _round is not one of them.\n");
  assert.deepEqual(runs(w), [id]);
});
