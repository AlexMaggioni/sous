// Runs whose sous home or project is reached through a symlink, on the fakes with a real worker
// process (8.2, 8.3). git prints a repository's top folder as its real path, so the run's place,
// each branch's worktree and a helper's worktree must keep the subfolder of the project, or none,
// whatever path reaches them. Each branch and each helper with place: worktree works in its own
// worktree, never in the run's folder, and discard runs the teardown in each worktree and removes
// every worktree and git branch of the run.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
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

/** A symlink beside the world's folder, named after it with `suffix`, to `target`. It goes when the test ends. */
function linkTo(t: { after(fn: () => void): void }, w: World, suffix: string, target: string): string {
  const link = `${w.dir}-${suffix}`;
  symlinkSync(target, link);
  t.after(() => unlinkSync(link));
  return link;
}

/** Commits these files to the world's project. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add files");
}

/** The folder the one turn whose step prompt is `prompt` ran in, as the fake saw it: its real path. */
function cwdOf(w: World, prompt: string): string {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  const cwd = found[0]!.cwd;
  assert.ok(cwd !== undefined, `the turn of ${prompt} has its folder`);
  return cwd;
}

/** The folders of the worktrees git lists for the project, as git prints them. */
const listed = (project: string): string[] => git(project, "worktree", "list", "--porcelain").split("\n").flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []));

/** Discards the run, then checks that each worktree of `folders` and each git branch of the run is gone, and git lists only the project. */
async function discarded(w: World, home: ReturnType<typeof homePaths>, id: string, folders: string[]): Promise<void> {
  const branches = w.record(id).worktrees.map((one) => one.branch);
  assert.deepEqual(await discardRun(home, id), { notes: [] });
  for (const folder of folders) assert.equal(existsSync(folder), false, `${folder} is gone`);
  for (const branch of branches) assert.equal(git(w.projectDir, "branch", "--list", branch), "", `${branch} is gone`);
  assert.deepEqual(listed(w.projectDir), [realpathSync(w.projectDir)]);
}

test("with the sous home reached through a symlink, each branch and a helper with place worktree work in their own worktrees, and discard removes them all", async (t) => {
  const w = world(t, RULES);
  const viaLink = homePaths(join(linkTo(t, w, "link", w.dir), "home"));
  const torn = join(w.dir, "torn.txt");
  commit(w, { ".sous/teardown.sh": `pwd -P >> '${torn}'\n` });
  const { id } = startRun(viaLink, TICKET, { project: w.projectDir, teardown: ".sous/teardown.sh" });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const run = join(viaLink.worktrees, id);
  const a = join(viaLink.worktrees, `${id}-review-1-a`);
  const b = join(viaLink.worktrees, `${id}-review-1-b`);
  const scout = join(viaLink.worktrees, `${id}-report-1-scout`);
  assert.equal(w.record(id).folder, run);
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(run));
  assert.equal(cwdOf(w, "Review A."), realpathSync(a), "branch a works in its own worktree");
  assert.equal(cwdOf(w, "Review B."), realpathSync(b), "branch b works in its own worktree");
  assert.equal(cwdOf(w, "Find the parser."), realpathSync(scout), "the helper works in its own worktree");
  assert.equal(git(a, "branch", "--show-current"), `sous/${id}-review-1-a`);
  assert.deepEqual(
    w.record(id).worktrees.map((one) => one.folder),
    [run, a, b, scout],
  );

  const real = [run, a, b, scout].map((folder) => realpathSync(folder));
  await discarded(w, viaLink, id, [run, a, b, scout]);
  assert.deepEqual(readFileSync(torn, "utf8").trim().split("\n"), real, "the teardown ran in each worktree");
});

test("with the sous home and the project, a subfolder of the repository, both reached through symlinks, the run and each worktree keep the subfolder", async (t) => {
  const w = world(t, RULES);
  commit(w, { "app/README.md": "The app.\n" });
  const viaLink = homePaths(join(linkTo(t, w, "link", w.dir), "home"));
  const project = linkTo(t, w, "app", join(w.projectDir, "app"));
  const { id } = startRun(viaLink, TICKET, { project, place: "worktree" });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const run = join(viaLink.worktrees, id);
  const a = join(viaLink.worktrees, `${id}-review-1-a`);
  const b = join(viaLink.worktrees, `${id}-review-1-b`);
  const scout = join(viaLink.worktrees, `${id}-report-1-scout`);
  assert.equal(w.record(id).folder, join(run, "app"));
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(join(run, "app")), "the run works in its worktree's app");
  assert.equal(cwdOf(w, "Review A."), realpathSync(join(a, "app")), "branch a works in its own worktree's app");
  assert.equal(cwdOf(w, "Review B."), realpathSync(join(b, "app")), "branch b works in its own worktree's app");
  assert.equal(cwdOf(w, "Find the parser."), realpathSync(join(scout, "app")), "the helper works in its own worktree's app");

  await discarded(w, viaLink, id, [run, a, b, scout]);
});

test("with place folder in a project reached through a symlink, the run works in the project, and each branch and a helper with place worktree in their own worktrees", async (t) => {
  const w = world(t, RULES);
  const project = linkTo(t, w, "project", w.projectDir);
  const { id } = startRun(w.home, TICKET, { project, place: "folder" });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const a = join(w.home.worktrees, `${id}-review-1-a`);
  const b = join(w.home.worktrees, `${id}-review-1-b`);
  const scout = join(w.home.worktrees, `${id}-report-1-scout`);
  assert.equal(w.record(id).folder, project);
  assert.equal(cwdOf(w, "Implement the ticket."), realpathSync(w.projectDir));
  assert.equal(cwdOf(w, "Review A."), realpathSync(a), "branch a works in its own worktree");
  assert.equal(cwdOf(w, "Review B."), realpathSync(b), "branch b works in its own worktree");
  assert.equal(cwdOf(w, "Find the parser."), realpathSync(scout), "the helper works in its own worktree");
  assert.deepEqual(
    w.record(id).worktrees.map((one) => one.folder),
    [a, b, scout],
  );

  await discarded(w, w.home, id, [a, b, scout]);
  assert.equal(existsSync(join(w.projectDir, "README.md")), true, "discard leaves the project");
});
