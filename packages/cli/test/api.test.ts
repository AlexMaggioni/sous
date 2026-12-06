// The JSON the new page reads: Home and Run, built from fixture runs written with the run store's
// own functions in a temp folder.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homeOf, runOf } from "../src/api.js";
import { ensureHome, homePaths, VERSION, type HomePaths } from "../src/home.js";
import { appendFailedCommand, appendMessage, appendTranscript, createRun, runPaths, updateMember, type MemberState, type RunPaths, type RunRecord } from "../src/store.js";
import { addSetup, DONE, PERSON, teamOfNames, type Team } from "../src/workflow.js";
import { git } from "./helpers/world.js";

/** A temp folder with an empty sous home in it. It goes when the test ends. */
function place(t: { after(fn: () => void): void }): { dir: string; home: HomePaths } {
  const dir = mkdtempSync(join(tmpdir(), "sous-api-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, home: ensureHome(homePaths(join(dir, "home"))) };
}

/** The team of `--team` with these names. */
function chain(...names: string[]): Team {
  const { team } = teamOfNames(names);
  assert.ok(team);
  return team;
}

/** Writes a run's record. A running run's worker is this process, so it counts as alive. */
function makeRun(home: HomePaths, id: string, team: Team, more: Partial<RunRecord> = {}): RunPaths {
  const run = runPaths(home, id);
  const status = more.status ?? "running";
  const projectDir = more.projectDir ?? join(home.home, "..");
  createRun(run, {
    id,
    status,
    createdAt: "2026-12-05T10:00:00.000Z",
    ...(status === "running" ? { pid: process.pid } : {}),
    projectDir,
    folder: projectDir,
    place: "folder",
    inputs: {},
    brief: "Add a CSV export to the invoices page.",
    team,
    agents: Object.fromEntries(Object.keys(team.members).map((name) => [name, { program: "claude" as const }])),
    ...more,
  });
  return run;
}

const member = (run: RunPaths, name: string, state: MemberState) => updateMember(run, name, (s) => Object.assign(s, state));

/** A line of the member's transcript at `at` milliseconds. */
const said = (run: RunPaths, name: string, at: number, text = "Working on it.") => appendTranscript(run, name, { role: "assistant", kind: "text", text, at, turn: 1 });

test("an empty runs folder gives no rows, and here is the project of the folder sous serve started in", (t) => {
  const { dir, home } = place(t);
  const repo = join(dir, "billing-api");
  mkdirSync(join(repo, "app"), { recursive: true });
  git(repo, "init", "--quiet");
  const cwd = join(repo, "app");

  const answer = homeOf(home, cwd);
  assert.deepEqual(answer.runs, []);
  assert.deepEqual(answer.here, { name: "billing-api", dir: cwd });
  assert.deepEqual(answer.projects, [{ name: "billing-api", dir: cwd }]);
  assert.equal(answer.version, VERSION);
});

test("a top run whose member asks the person needs you, with one need", (t) => {
  const { dir, home } = place(t);
  const run = makeRun(home, "r-7k2m", chain("implementer", "reviewer"));
  appendMessage(run, PERSON, "implementer", "Add a CSV export.", { brief: true });
  const question = appendMessage(run, "reviewer", PERSON, "Should refunds show as negative amounts?");

  const [row, ...rest] = homeOf(home, dir).runs;
  assert.equal(rest.length, 0);
  assert.ok(row);
  assert.equal(row.id, "r-7k2m");
  assert.equal(row.needsYou, true);
  assert.equal(row.needs.length, 1);
  const need = row.needs[0]!;
  assert.equal(need.member, "reviewer");
  assert.equal(need.kind, "question");
  assert.equal(need.seq, question.seq);
  assert.equal(need.text, "Should refunds show as negative amounts?");
  assert.equal(need.at, question.at);
  assert.equal(need.next, undefined);
});

test("a helper run is not a top row, and shows under the run that started it", (t) => {
  const { dir, home } = place(t);
  makeRun(home, "r-top", chain("implementer", "reviewer"), { helpers: [{ id: "r-help", name: "explore", member: "implementer" }] });
  makeRun(home, "r-help", chain("explore"), { createdAt: "2026-12-05T10:05:00.000Z", parent: { run: "r-top", member: "implementer", name: "explore" } });

  const rows = homeOf(home, dir).runs;
  assert.deepEqual(
    rows.map((row) => row.id),
    ["r-top"],
  );
  assert.deepEqual(
    rows[0]!.helpers.map((helper) => [helper.id, helper.name, helper.member, helper.depth]),
    [["r-help", "explore", "implementer", 1]],
  );
});

test("runOf gives undefined for an unknown run", (t) => {
  const { home } = place(t);
  assert.equal(runOf(home, "r-none"), undefined);
});

test("a run with a brief and a tell gives thread entries in seq order, a brief and a message, with from and to", (t) => {
  const { home } = place(t);
  const run = makeRun(home, "r-3f9a", chain("implementer", "reviewer"));
  appendMessage(run, PERSON, "implementer", "Add a CSV export.", { brief: true });
  appendMessage(run, PERSON, "reviewer", "Check the quoting of names too.");

  const thread = runOf(home, "r-3f9a")!.thread;
  assert.deepEqual(
    thread.map((entry) => (entry.kind === "brief" || entry.kind === "message" ? { kind: entry.kind, seq: entry.seq, seqs: entry.seqs, from: entry.from, to: entry.to, text: entry.text } : { kind: entry.kind })),
    [
      { kind: "brief", seq: 1, seqs: [1], from: PERSON, to: ["implementer"], text: "Add a CSV export." },
      { kind: "message", seq: 2, seqs: [2], from: PERSON, to: ["reviewer"], text: "Check the quoting of names too." },
    ],
  );
});

test("each of the eight member states comes from the run files", (t) => {
  const { home } = place(t);
  const states = (id: string) => Object.fromEntries(runOf(home, id)!.members.map((m) => [m.name, m.state]));

  // A running run: setup had its turn, the person holds implementer, reviewer asks, verifier works,
  // writer had a turn and waits, and fixer had none.
  const team = chain("implementer", "reviewer", "verifier", "writer", "fixer");
  addSetup(team);
  const busy = makeRun(home, "r-busy", team, { setup: true });
  member(busy, "setup", { turns: 1, turn: 1 });
  member(busy, "implementer", { turns: 1, turn: 1, hold: { pid: process.pid } });
  member(busy, "reviewer", { turns: 1, turn: 1 });
  appendMessage(busy, "reviewer", PERSON, "Should refunds show as negative amounts?");
  member(busy, "verifier", { turns: 0, turn: 1, running: true });
  member(busy, "writer", { turns: 1, turn: 1 });
  assert.deepEqual(states("r-busy"), { setup: "done", implementer: "joined", reviewer: "asking", verifier: "working", writer: "idle", fixer: "not started" });

  // A failed run: reviewer took the last turn.
  const failed = makeRun(home, "r-1c5f", chain("implementer", "reviewer"), { status: "failed", reason: "The program ended.", endedAt: "2026-12-05T10:10:00.000Z" });
  member(failed, "implementer", { turns: 1, turn: 1 });
  said(failed, "implementer", 1_000);
  member(failed, "reviewer", { turns: 1, turn: 1 });
  said(failed, "reviewer", 2_000);
  assert.deepEqual(states("r-1c5f"), { implementer: "done", reviewer: "failed" });

  // A stopped session.
  const stopped = makeRun(home, "r-6e0b", chain("agent"), { status: "stopped", reason: "The worker got SIGTERM.", endedAt: "2026-12-05T10:10:00.000Z" });
  member(stopped, "agent", { turns: 0, turn: 1, goOn: true });
  said(stopped, "agent", 1_000);
  assert.deepEqual(states("r-6e0b"), { agent: "stopped" });
});

test("a failed check then a pass on a route counts one failure, and only a failed newest entry sets failLast", (t) => {
  const { home } = place(t);
  const team: Team = {
    start: "implementer",
    members: {
      implementer: { fresh: false, to: { reviewer: { run: "pnpm test" } }, next: "reviewer" },
      reviewer: { fresh: false, to: { implementer: { run: "pnpm lint" }, [DONE]: {} }, next: DONE },
    },
  };
  const run = makeRun(home, "r-9d4c", team, { workflow: { name: "implement-ticket", file: "/w/implement-ticket.md" } });
  const check = (command: string, code: number) => ({ run: command, code, output: code ? "1 failed" : "all passed", ms: 1200 });
  appendMessage(run, PERSON, "implementer", "Add a CSV export.", { brief: true });
  appendFailedCommand(run, "implementer", "reviewer", check("pnpm test", 1));
  appendMessage(run, "implementer", "reviewer", "Ready for review.", { command: check("pnpm test", 0) });
  appendMessage(run, "reviewer", "implementer", "Quote the names.", { command: check("pnpm lint", 0) });
  appendFailedCommand(run, "reviewer", "implementer", check("pnpm lint", 1));

  const routes = runOf(home, "r-9d4c")!.team!.routes;
  const route = (from: string, to: string) => {
    const found = routes.find((r) => r.from === from && r.to === to);
    assert.ok(found, `the route ${from} to ${to}`);
    return { taken: found.taken, failed: found.failed, last: found.last, failLast: found.failLast };
  };
  assert.deepEqual(route("implementer", "reviewer"), { taken: 1, failed: 1, last: false, failLast: false });
  assert.deepEqual(route("reviewer", "implementer"), { taken: 1, failed: 1, last: true, failLast: true });
});

test("a member's Join can start once the member has a session, and its command is sous join <run> <member>", (t) => {
  const { home } = place(t);
  const run = makeRun(home, "r-2b7e", chain("implementer", "reviewer"));
  member(run, "reviewer", { turns: 1, turn: 1, sessionId: "s-1" });

  const reviewer = runOf(home, "r-2b7e")!.members.find((m) => m.name === "reviewer")!;
  assert.equal(reviewer.join.can, true);
  assert.equal(reviewer.join.why, undefined);
  assert.equal(reviewer.join.run, "r-2b7e");
  assert.equal(reviewer.join.member, "reviewer");
  assert.equal(reviewer.join.command, "sous join r-2b7e reviewer");
});
