// What the page reads of a helper: its row in the starter's run says why it was started, what it
// is (a plain session, an agent or a workflow), each member's harness, model and effort, and its
// place, folder and branch. A workflow whose file is in neither workflow folder is made for this
// run. The helper's own run gives the same reason and the same mark.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runOf } from "../src/api.js";
import { ensureHome, homePaths, type HomePaths } from "../src/home.js";
import { createRun, runPaths, type Helper, type ResolvedAgent, type RunRecord } from "../src/store.js";
import { addSetup, DONE, OVERSEER, teamOfNames, type Team } from "../src/workflow.js";

interface World {
  home: HomePaths;
  /** The starter's project, where a helper that shares its starter's folder works. */
  project: string;
}

/** A temp folder with an empty sous home and a project folder. It goes when the test ends. */
function world(t: { after(fn: () => void): void }): World {
  const dir = mkdtempSync(join(tmpdir(), "sous-api-helpers-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { home: ensureHome(homePaths(join(dir, "home"))), project: join(dir, "billing-api") };
}

/** The team of `--team` with these names. */
function chain(...names: string[]): Team {
  const { team } = teamOfNames(names);
  assert.ok(team);
  return team;
}

/** Each member of the team on Claude Code with no agent file, as a plain session runs. */
const plain = (team: Team): Record<string, ResolvedAgent> => Object.fromEntries(Object.keys(team.members).map((name) => [name, { program: "claude" as const }]));

/** A done run's record in the world's project, its fields over these defaults. */
function makeRun(w: World, id: string, team: Team, more: Partial<RunRecord> = {}): void {
  createRun(runPaths(w.home, id), {
    id,
    status: "done",
    createdAt: "2026-12-08T10:00:00.000Z",
    endedAt: "2026-12-08T10:30:00.000Z",
    result: "Done.",
    projectDir: w.project,
    folder: w.project,
    place: "folder",
    inputs: {},
    brief: "Make the date parser accept ISO weeks.",
    team,
    agents: plain(team),
    ...more,
  });
}

/** The run r-top, whose member lead started these helpers. */
function starter(w: World, helpers: Helper[]): void {
  makeRun(w, "r-top", chain("lead"), { status: "running", pid: process.pid, helpers });
}

/** A helper of lead in r-top. */
const parentOf = (name: string, why?: string): RunRecord["parent"] => ({ run: "r-top", member: "lead", name, ...(why === undefined ? {} : { why }) });

/** The row of the helper `id` in r-top, as GET /api/runs/r-top gives it. */
function rowOf(w: World, id: string) {
  const row = runOf(w.home, "r-top")?.helpers.find((helper) => helper.id === id);
  assert.ok(row, `r-top lists the helper ${id}`);
  return row;
}

test("a plain session's row has its reason, its kind, its member's settings and the folder it shares", (t) => {
  const w = world(t);
  starter(w, [{ id: "r-probe", name: "probe", member: "lead" }]);
  const team = chain("probe");
  team.members.probe = { ...team.members.probe!, model: "sonnet", effort: "high" };
  const why = "Check the parser alone, before the fix.";
  makeRun(w, "r-probe", team, { parent: parentOf("probe", why) });

  const row = rowOf(w, "r-probe");
  assert.equal(row.why, why);
  assert.equal(row.kind, "session");
  assert.equal(row.workflow, undefined);
  assert.deepEqual(row.members, [{ name: "probe", harness: "claude", model: "sonnet", effort: "high" }]);
  assert.equal(row.place, "folder");
  assert.equal(row.folder, w.project);
  assert.equal(row.branch, undefined);
});

test("an agent's row names its harness, the member's settings over the agent's, and no reason when none was given", (t) => {
  const w = world(t);
  starter(w, [{ id: "r-critic", name: "critic", member: "lead" }]);
  const team = chain("critic");
  team.members.critic = { ...team.members.critic!, effort: "high" };
  const agent: ResolvedAgent = { program: "codex", file: join(w.project, ".codex", "agents", "critic.toml"), model: "gpt-fake", effort: "low" };
  makeRun(w, "r-critic", team, { parent: parentOf("critic"), agents: { critic: agent } });

  const row = rowOf(w, "r-critic");
  assert.equal(Object.hasOwn(row, "why"), false, "a helper started with no why has none");
  assert.equal(row.kind, "agent");
  assert.deepEqual(row.members, [{ name: "critic", harness: "codex", model: "gpt-fake", effort: "high" }]);
});

test("a workflow made for this run lists its members in team order, without setup and the overseer, in its worktree on its branch", (t) => {
  const w = world(t);
  starter(w, [{ id: "r-loop", name: "fix-loop", member: "lead" }]);
  const team = chain("fixer", "checker");
  team.members.checker = { ...team.members.checker!, harness: "codex", model: "gpt-fake" };
  addSetup(team);
  team.members[OVERSEER] = { agent: "watcher", fresh: false, to: { fixer: {}, checker: {}, [DONE]: {} } };
  const agents = { ...plain(team), checker: { program: "codex" as const } };
  const worktree = join(w.project, "..", "worktrees", "r-loop");
  const file = join(w.project, "plans", "fix-loop.md");
  makeRun(w, "r-loop", team, {
    parent: parentOf("fix-loop", "Fix the parser with a second pair of eyes."),
    agents,
    setup: true,
    overseer: OVERSEER,
    workflow: { name: "fix-loop", file },
    place: "worktree",
    folder: worktree,
    branch: "sous/r-loop",
  });

  const row = rowOf(w, "r-loop");
  assert.equal(row.kind, "workflow");
  assert.deepEqual(row.workflow, { name: "fix-loop", file, made: true });
  assert.deepEqual(row.members, [
    { name: "fixer", harness: "claude" },
    { name: "checker", harness: "codex", model: "gpt-fake" },
  ]);
  assert.equal(row.place, "worktree");
  assert.equal(row.folder, worktree);
  assert.equal(row.branch, "sous/r-loop");
});

test("a workflow from the project's or the home's workflow folder is not made for this run", (t) => {
  const w = world(t);
  starter(w, [
    { id: "r-saved", name: "ticket", member: "lead" },
    { id: "r-home", name: "nightly", member: "lead" },
  ]);
  const saved = join(w.project, ".sous", "workflows", "ticket.md");
  const homeFile = join(w.home.workflows, "nightly.md");
  makeRun(w, "r-saved", chain("implementer"), { parent: parentOf("ticket"), workflow: { name: "ticket", file: saved } });
  makeRun(w, "r-home", chain("watcher"), { parent: parentOf("nightly"), workflow: { name: "nightly", file: homeFile } });

  assert.deepEqual(rowOf(w, "r-saved").workflow, { name: "ticket", file: saved });
  assert.deepEqual(rowOf(w, "r-home").workflow, { name: "nightly", file: homeFile });
  assert.deepEqual(runOf(w.home, "r-saved")?.workflow, { name: "ticket", file: saved });
});

test("the helper's own run gives its starter's reason and marks a workflow made for this run", (t) => {
  const w = world(t);
  starter(w, [{ id: "r-loop", name: "fix-loop", member: "lead" }]);
  const why = "Fix the parser with a second pair of eyes.";
  const file = join(w.project, "plans", "fix-loop.md");
  makeRun(w, "r-loop", chain("fixer", "checker"), { parent: parentOf("fix-loop", why), workflow: { name: "fix-loop", file } });

  const run = runOf(w.home, "r-loop");
  assert.ok(run);
  assert.deepEqual(run.parent, { run: "r-top", member: "lead", name: "fix-loop", why });
  assert.deepEqual(run.workflow, { name: "fix-loop", file, made: true });
});
