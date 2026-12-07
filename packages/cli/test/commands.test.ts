// The small commands: help, version, and what wait and run say to a wrong call.

import assert from "node:assert/strict";
import { test } from "node:test";
import { homePaths, VERSION } from "../src/home.js";
import { createRun, runPaths, type RunRecord } from "../src/store.js";
import { promptTeam } from "../src/workflow.js";
import { world } from "./helpers/world.js";

test("sous help fits one screen and documents wait's exit codes", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  const lines = help.stdout.trimEnd().split("\n");
  assert.ok(lines.length <= 24, `help has ${lines.length} lines`);
  assert.ok(lines.every((line) => line.length <= 100), "no line is wider than 100 columns");
  for (const command of ["run", "wait", "status", "log", "stop", "check", "version"]) assert.match(help.stdout, new RegExp(`sous ${command}`));
  for (const code of ["0", "1", "2", "3", "4", "5"]) assert.match(help.stdout, new RegExp(`\\b${code}\\b`));
});

test("sous help names the commands and flags that bring the person in", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  assert.equal(help.code, 0, help.stderr);
  for (const command of ["tell", "approve", "join", "resume", "discard"]) assert.match(help.stdout, new RegExp(`sous ${command}\\b`));
  for (const flag of ["--hands-off", "--overseer", "--set"]) assert.match(help.stdout, new RegExp(flag));
});

test("sous version prints the version", async (t) => {
  const w = world(t);
  const version = await w.sous("version");
  assert.equal(version.code, 0);
  assert.equal(version.stdout.trim(), VERSION);
});

// Agents reach for both forms. The skill trial saw `sous check --help` and `sous --version` exit 2.
test("--help or -h after any command prints the help, and sous --version prints the version", async (t) => {
  const w = world(t);
  const help = await w.sous("help");
  for (const call of [["check", "--help"], ["schedule", "--help"], ["run", "ticket", "-h"], ["tell", "20261207-141502-3f9a", "--help"], ["skill", "--help"]]) {
    const out = await w.sous(...call);
    assert.equal(out.code, 0, `sous ${call.join(" ")}: ${out.stderr}`);
    assert.equal(out.stdout, help.stdout, `sous ${call.join(" ")} prints the help`);
  }
  const version = await w.sous("--version");
  assert.equal(version.code, 0, version.stderr);
  assert.equal(version.stdout.trim(), VERSION);
  // Only a word that is exactly --help counts. A message that names the flag is a message.
  const message = await w.sous("tell", "nope", "add a --help flag");
  assert.equal(message.code, 2);
  assert.doesNotMatch(message.stdout, /sous run/);
});

test("a wrong call exits 2 with a reason, and wait on an unknown run exits 2", async (t) => {
  const w = world(t);
  const none = await w.sous("run");
  assert.equal(none.code, 2);
  assert.match(none.stderr, /prompt|workflow/);
  const unknown = await w.sous("wait", "no-such-run");
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /no-such-run/);
  const flag = await w.sous("status", "--colour");
  assert.equal(flag.code, 2);
  assert.match(flag.stderr, /colour/);
});

test("wait --timeout exits 5 while the run goes on", async (t) => {
  const w = world(t, [{ match: "Take your time", calls: [], hold: "never-made", answer: "ok" }]);
  const started = await w.sous("run", "Take your time.");
  assert.equal(started.code, 0, started.stderr);
  const id = started.stdout.trim();
  const waited = await w.sous("wait", id, "--timeout", "1");
  assert.equal(waited.code, 5, waited.stdout + waited.stderr);
  assert.equal((await w.sous("stop", id)).code, 0);
});

test("run <workflow> --wait --timeout takes the timeout as wait does, not as an input", async (t) => {
  const w = world(t, [{ match: "Take your time", calls: [], hold: "never-made", answer: "ok" }]);
  w.workflow("slow", ["---", "team:", "  agent:", "    to: [done]", "---", "Take your time.", ""].join("\n"));
  const ran = await w.sous("run", "slow", "--wait", "--timeout", "1", "--json");
  assert.equal(ran.code, 5, ran.stdout + ran.stderr);
  const id = (JSON.parse(ran.stdout) as { id: string; status: string }).id;
  assert.equal((JSON.parse(ran.stdout) as { status: string }).status, "running");
  assert.equal((await w.sous("stop", id)).code, 0);
});

test("sous status lists the newest run first, also for runs started in the same second", async (t) => {
  const w = world(t);
  const home = homePaths(w.home);
  // The same second, and the run started later has the suffix that sorts first.
  const runs: Array<[string, string]> = [
    ["20261203-120000-zzzz", "2026-12-03T12:00:00.100Z"],
    ["20261203-120000-aaaa", "2026-12-03T12:00:00.900Z"],
  ];
  for (const [id, createdAt] of runs) {
    const record: RunRecord = { id, status: "done", createdAt, projectDir: w.home, folder: w.home, place: "folder", inputs: {}, brief: `Brief of ${id}.`, team: promptTeam(), agents: {}, result: `Result of ${id}.` };
    createRun(runPaths(home, id), record);
  }
  const listed = await w.sous("status");
  assert.equal(listed.code, 0, listed.stderr);
  const ids = listed.stdout.trim().split("\n").map((line) => line.split(/\s+/)[0]);
  assert.deepEqual(ids, ["20261203-120000-aaaa", "20261203-120000-zzzz"]);
});
