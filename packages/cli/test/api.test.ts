// The JSON the page reads: Home and Run, built from fixture runs written with the run store's
// own functions in a temp folder.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homeOf, runOf } from "../src/api.js";
import { ensureHome, homePaths, VERSION, type HomePaths } from "../src/home.js";
import { appendFailedCommand, appendMessage, appendTranscript, createRun, runPaths, updateMember, type MemberState, type RunPaths, type RunRecord } from "../src/store.js";
import { addSetup, bindInputs, DONE, PERSON, SETUP, teamOfNames, type Team } from "../src/workflow.js";
import { setupPrompt } from "../src/words.js";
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
  // The repository has no commit yet, so a run there works in the folder.
  assert.deepEqual(answer.projects, [{ name: "billing-api", dir: cwd, folderOnly: true }]);
  assert.equal(answer.version, VERSION);
});

test("a project with a git commit is not marked folderOnly, so a run there may take a worktree", (t) => {
  const { dir, home } = place(t);
  const repo = join(dir, "shop");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "--quiet");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--allow-empty", "-m", "Start");

  assert.deepEqual(homeOf(home, repo).projects, [{ name: "shop", dir: repo }]);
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

/** The title of each top run on Home, by run id. */
const titles = (home: HomePaths, dir: string) => Object.fromEntries(homeOf(home, dir).runs.map((row) => [row.id, row.title]));

test("a workflow run's title is its workflow's name and its first input's value, or the name alone when that value is empty", (t) => {
  const { dir, home } = place(t);
  const flow = (name: string) => ({ workflow: { name, file: `/w/${name}.md` } });
  makeRun(home, "r-ticket", chain("implementer"), { ...flow("implement-ticket"), inputs: { ticket: "TK-142", test: "pnpm test" } });
  makeRun(home, "r-notes", chain("writer"), { ...flow("release-notes"), inputs: { since: "v2.3.0" } });
  makeRun(home, "r-none", chain("triager"), { ...flow("triage"), inputs: {} });
  makeRun(home, "r-empty", chain("implementer"), { ...flow("implement-ticket"), inputs: { ticket: "", test: "pnpm test" } });

  assert.deepEqual(titles(home, dir), { "r-ticket": "implement-ticket TK-142", "r-notes": "release-notes v2.3.0", "r-none": "triage", "r-empty": "implement-ticket" });
  assert.equal(runOf(home, "r-ticket")!.title, "implement-ticket TK-142");
});

test("any other run's title is its brief's first sentence, without one trailing period", (t) => {
  const { dir, home } = place(t);
  const briefs: Record<string, string> = {
    "r-one": "Fix the failing date test.",
    "r-two": "Show the queue position in sous status. A run that waits for a slot should say where it stands in the queue.",
    "r-ask": "\n\nWhy does the export time out? Look at the logs first.\nThen fix it.",
    "r-bang": "Ship it! Then tell the team.",
    "r-line": "Upgrade to Node 24\nand fix what breaks.",
    "r-dots": "Bump the version to v2.3.0 and tag it..",
  };
  for (const [id, brief] of Object.entries(briefs)) makeRun(home, id, chain("agent"), { brief });
  const long = "word ".repeat(30).trim();
  makeRun(home, "r-long", chain("agent"), { brief: long });

  assert.deepEqual(titles(home, dir), {
    "r-one": "Fix the failing date test",
    "r-two": "Show the queue position in sous status",
    "r-ask": "Why does the export time out?",
    "r-bang": "Ship it!",
    "r-line": "Upgrade to Node 24",
    "r-dots": "Bump the version to v2.3.0 and tag it.",
    "r-long": `${long.slice(0, 77)}...`,
  });
});

test("a workflow run's title takes the first input sous recorded, which leaves out an optional input the run did not get", (t) => {
  const { dir, home } = place(t);
  const notes = { name: "release-notes", brief: "Write the notes since {{since}} for {{channel}}.", inputs: { since: { required: false }, channel: { required: false, default: "#releases" } } };
  const { inputs, problems } = bindInputs(notes, {});
  assert.deepEqual(problems, []);
  makeRun(home, "r-notes", chain("writer"), { workflow: { name: "release-notes", file: "/w/release-notes.md" }, inputs });

  assert.deepEqual(titles(home, dir), { "r-notes": "release-notes #releases" });
});

test("a brief's first sentence ends only where the word before its mark has a letter and no period of its own", (t) => {
  const { dir, home } = place(t);
  const briefs: Record<string, string> = {
    "r-step": "1. Read the ticket. Then open a PR.",
    "r-eg": "Use e.g. the queue.",
    "r-ie": "Fix the bug in date.ts, i.e. the week parse. Then run the tests.",
    "r-wait": "Wait... then retry.",
    "r-ask": "Is it done? Check.",
    "r-two": "Show the queue position in sous status. A run that waits for a slot should say where it stands in the queue.",
  };
  for (const [id, brief] of Object.entries(briefs)) makeRun(home, id, chain("agent"), { brief });
  const long = `Use ${"e.g. ".repeat(30)}the queue.`;
  makeRun(home, "r-long", chain("agent"), { brief: long });

  assert.deepEqual(titles(home, dir), {
    "r-step": "1. Read the ticket",
    "r-eg": "Use e.g. the queue",
    "r-ie": "Fix the bug in date.ts, i.e. the week parse",
    "r-wait": "Wait... then retry",
    "r-ask": "Is it done?",
    "r-two": "Show the queue position in sous status",
    "r-long": `${long.slice(0, 77)}...`,
  });
});

test("the thread leaves out the setup prompt sous wrote for the person, and keeps what the person later tells setup", (t) => {
  const { home } = place(t);
  const team = chain("implementer", "reviewer");
  addSetup(team);
  const run = makeRun(home, "r-7k2m", team, { setup: true });
  appendMessage(run, PERSON, SETUP, setupPrompt(team.start));
  appendMessage(run, SETUP, "implementer", "Installed the packages; pnpm test runs.");
  appendMessage(run, PERSON, "implementer", "Add a CSV export.", { brief: true });
  appendMessage(run, PERSON, SETUP, "Copy .env.example to .env too.");

  const answer = runOf(home, "r-7k2m")!;
  assert.deepEqual(
    answer.thread.map((entry) => (entry.kind === "note" || entry.kind === "refused" || entry.kind === "failed" || entry.kind === "helper" ? { kind: entry.kind } : { kind: entry.kind, seq: entry.seq, from: entry.from, to: entry.to })),
    [
      { kind: "setup", seq: 2, from: SETUP, to: ["implementer"] },
      { kind: "brief", seq: 3, from: PERSON, to: ["implementer"] },
      { kind: "message", seq: 4, from: PERSON, to: [SETUP] },
    ],
  );
  const route = answer.team!.routes.find((one) => one.from === SETUP && one.to === "implementer");
  assert.equal(route?.taken, 1);
  assert.equal(route?.last, true);
});

test("without setup on the record, a person's message with the setup prompt's text stays in the thread", (t) => {
  const { home } = place(t);
  const team = chain("setup", "implementer");
  const run = makeRun(home, "r-plain", team);
  appendMessage(run, PERSON, "setup", setupPrompt(team.start));

  const thread = runOf(home, "r-plain")!.thread;
  assert.equal(thread.length, 1);
  assert.equal(thread[0]!.kind, "message");
});

test("a working member's now words its latest tool call as E does, and any other tool as using <tool>", (t) => {
  const { home } = place(t);
  const run = makeRun(home, "r-now", chain("implementer"));
  member(run, "implementer", { turns: 0, turn: 1, running: true });
  const now = () => runOf(home, "r-now")!.members.find((one) => one.name === "implementer")?.now;
  // Claude Code writes a call's input as JSON. Codex writes its shell command's text as it is.
  const json = (input: Record<string, unknown>) => JSON.stringify(input);
  const cases: Array<[string, string, string]> = [
    ["Read", json({ file_path: "src/lib/date.test.ts" }), "reading src/lib/date.test.ts"],
    ["Write", json({ file_path: "src/webhooks/retry.ts", content: "export {};" }), "writing src/webhooks/retry.ts"],
    ["Edit", json({ file_path: "src/webhooks/retry.ts", old_string: "a", new_string: "b" }), "editing src/webhooks/retry.ts"],
    ["MultiEdit", json({ file_path: "src/lib/date.ts", edits: [{ old_string: "a", new_string: "b" }] }), "editing src/lib/date.ts"],
    ["Bash", json({ command: "pnpm test -- webhooks", description: "Run the webhook tests" }), "running pnpm test -- webhooks"],
    ["Grep", json({ pattern: "formatDay", path: "src" }), "searching formatDay"],
    ["Glob", json({ pattern: "src/**/*.test.ts" }), "searching src/**/*.test.ts"],
    ["WebFetch", json({ url: "https://nodejs.org/en/blog/release/v24.0.0", prompt: "What changed?" }), "fetching https://nodejs.org/en/blog/release/v24.0.0"],
    ["WebSearch", json({ query: "node 24 punycode" }), "searching the web for node 24 punycode"],
    ["Bash", "pnpm test", "running pnpm test"],
    ["mcp__linear__get_issue", json({ query: "TK-139" }), "using get_issue: TK-139"],
    ["TodoWrite", json({ todos: [] }), "using TodoWrite"],
  ];
  cases.forEach(([toolName, text, expected], index) => {
    appendTranscript(run, "implementer", { role: "assistant", kind: "toolCall", toolName, text, at: 1000 + index, turn: 1 });
    assert.equal(now(), expected, toolName);
  });
});
