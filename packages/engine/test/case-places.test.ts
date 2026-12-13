// Runs whose project path is typed in another case than the disk's, on the fakes with a real
// worker process (decision 124). On a disk that ignores case, as macOS has by default, the path
// still names the project, while git prints the repository's top folder in the disk's case. The
// run's place and each worktree must keep the project's subfolder, or none, as with the disk's
// case. Where the disk tells case apart, the path names no folder, and each test says it skipped.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { startRun } from "../src/dispatch.js";
import { discardRun } from "../src/runs.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, world, type World } from "./helpers/world.js";

/** A ticket whose review runs the branches a and b at once, and whose report starts the helper scout in a worktree of its own. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
  parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
  agent("report", "Report.", { helpers: { mode: "on", max: 2, depth: 2 } }),
]);

const RULES = [
  { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
  { match: "Review A\\.$", calls: [handoff("A done.")] },
  { match: "Review B\\.$", calls: [handoff("B done.")] },
  { match: "Report\\.$", calls: [{ tool: "start", args: { name: "scout", prompt: "Find the parser.", place: "worktree" } }] },
  { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
  { match: "The helper scout is done", calls: [handoff("Reported.")] },
];

const SKIPPED = "this disk tells case apart, so a path typed in another case names no folder";

/** The world's project folder, or its subfolder `sub`, typed in upper case. Undefined when that path names no folder, on a disk that tells case apart. */
function upper(w: World, sub = ""): string | undefined {
  const typed = join(dirname(w.projectDir), basename(w.projectDir).toUpperCase(), sub.toUpperCase());
  return existsSync(typed) ? typed : undefined;
}

/** The folder the one turn whose step prompt is `prompt` ran in, as the fake saw it: its real path. */
function cwdOf(w: World, prompt: string): string {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  const cwd = found[0]!.cwd;
  assert.ok(cwd !== undefined, `the turn of ${prompt} has its folder`);
  return cwd;
}

/** The worktrees of the run's branches a and b and of its helper scout. */
const worktreesOf = (w: World, id: string): string[] => ["review-1-a", "review-1-b", "report-1-scout"].map((name) => join(w.home.worktrees, `${id}-${name}`));

/** Checks that the branches a and b and the helper scout each worked in the subfolder `sub` of their own worktree, and that discard removes the run's worktrees and leaves the project. */
async function ownWorktrees(w: World, id: string, sub: string, run?: string): Promise<void> {
  const [a, b, scout] = worktreesOf(w, id);
  assert.equal(cwdOf(w, "Review A."), realpathSync(join(a!, sub)), "branch a works in its own worktree");
  assert.equal(cwdOf(w, "Review B."), realpathSync(join(b!, sub)), "branch b works in its own worktree");
  assert.equal(cwdOf(w, "Find the parser."), realpathSync(join(scout!, sub)), "the helper works in its own worktree");
  assert.equal(git(a!, "branch", "--show-current"), `sous/${id}-review-1-a`);
  assert.deepEqual(
    w.record(id).worktrees.map((one) => one.folder),
    [...(run ? [run] : []), a, b, scout],
  );
  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  for (const folder of [...(run ? [run] : []), a!, b!, scout!]) assert.equal(existsSync(folder), false, `${folder} is gone`);
  assert.equal(existsSync(join(w.projectDir, "README.md")), true, "discard leaves the project");
}

test("with the project typed in another case, the run works in its own worktree, and each branch and a helper with place worktree in theirs", async (t) => {
  const w = world(t, RULES);
  const project = upper(w);
  if (project === undefined) return t.skip(SKIPPED);
  const { id } = startRun(w.home, TICKET, { project });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const run = join(w.home.worktrees, id);
  assert.equal(w.record(id).folder, run, "the run's folder is its worktree");
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(run));
  assert.equal(existsSync(join(w.home.worktrees, basename(project))), false, "nothing is made beside the worktrees");
  await ownWorktrees(w, id, "", run);
});

test("with the project, a subfolder of the repository, typed in another case, the run and each worktree keep the subfolder in the disk's case", async (t) => {
  const w = world(t, RULES);
  mkdirSync(join(w.projectDir, "app"));
  writeFileSync(join(w.projectDir, "app", "README.md"), "The app.\n");
  git(w.projectDir, "add", "app/README.md");
  git(w.projectDir, "commit", "--quiet", "-m", "Add the app");
  const project = upper(w, "app");
  if (project === undefined) return t.skip(SKIPPED);
  const { id } = startRun(w.home, TICKET, { project });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const run = join(w.home.worktrees, id);
  assert.equal(w.record(id).folder, join(run, "app"), "the run's folder is its worktree's app");
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(join(run, "app")));
  await ownWorktrees(w, id, "app", run);
});

test("with place folder in a project typed in another case, the run works in the project, and each branch and a helper with place worktree in their own worktrees", async (t) => {
  const w = world(t, RULES);
  const project = upper(w);
  if (project === undefined) return t.skip(SKIPPED);
  const { id } = startRun(w.home, TICKET, { project, place: "folder" });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  assert.equal(w.record(id).folder, project);
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(w.projectDir));
  await ownWorktrees(w, id, "");
});
