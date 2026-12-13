// The names of the worktrees of a run's branches and helpers, on the fakes with a real worker
// process (decisions 122 and 124). Ids may hold dashes, so two frames can get one name: r.1/1-x and
// r-1.1/x both give <run>-r-1-1-x. The later frame then takes the first of -2, -3 and on that no
// frame holds, so each frame works in its own worktree, on its own git branch. A git branch the run
// did not make holds its name as well: a new worktree never takes it up, not even one made after the
// run named the worktree, and discard never deletes it.

import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { discardRun } from "../src/runs.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, release, repliesOf, waitFor, withEnv, world, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const BRANCHER = new URL("./helpers/branch-after-save.mjs", import.meta.url).href;

/** The record's line of the worktree and git branch named `name` after the run's id, which the frame `frame` holds. */
function placeOf(w: World, id: string, name: string, frame: string): { folder: string; branch: string; frame: string } {
  return { folder: join(w.home.worktrees, `${id}-${name}`), branch: `sous/${id}-${name}`, frame };
}

/** The one turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string) {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

test("two branches whose worktree names come out the same each work in their own worktree, the later one numbered -2", async (t) => {
  const w = world(t, [
    { match: "Do one\\.$", calls: [{ tool: "Bash", args: { command: "echo first > first.txt && git add first.txt && git -c commit.gpgsign=false commit -qm first" } }, handoff("One.")] },
    { match: "Do two\\.$", calls: [handoff("Two.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  const p = plan("ticket", [
    parallel("r", [agent("1-x", "Do one.")], { exits: [exit("r-1")] }),
    parallel("r-1", [agent("x", "Do two.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const one = placeOf(w, id, "r-1-1-x", "r.1/1-x");
  const two = placeOf(w, id, "r-1-1-x-2", "r-1.1/x");
  assert.equal(turnOf(w, "Do one.").cwd, one.folder);
  assert.equal(turnOf(w, "Do two.").cwd, two.folder);
  assert.equal(git(one.folder, "branch", "--show-current"), one.branch);
  assert.equal(git(two.folder, "branch", "--show-current"), two.branch);
  assert.equal(existsSync(join(two.folder, "first.txt")), false, "the later branch starts from the run's folder, without the first branch's commit");
  assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, one, two]);
  const messages = readEvents(w.run(id)).flatMap((event) => (event.kind === "handoff" && event.entry === "r-1.1" ? [event.message] : []));
  assert.deepEqual(messages, [`The branch x worked on the git branch ${two.branch} in ${two.folder}. It said:\n\nTwo.`]);
});

test("two helpers whose worktree names come out the same each work in their own worktree, the later one numbered -2", async (t) => {
  const w = world(t, [
    { match: "Lead one\\.$", calls: [{ tool: "start", args: { name: "1-x", prompt: "Find one.", place: "worktree" } }] },
    { match: "Find one\\.$", calls: [handoff("Found one.")] },
    { match: "The helper 1-x is done", calls: [handoff("Led one.")] },
    { match: "Lead two\\.$", calls: [{ tool: "start", args: { name: "x", prompt: "Find two.", place: "worktree" } }] },
    { match: "Find two\\.$", calls: [handoff("Found two.")] },
    { match: "The helper x is done", calls: [handoff("Done.")] },
  ]);
  const ON = { mode: "on", max: 2, depth: 2 } as const;
  // The helpers a.1/~1-x and a-1.1/~x both give <run>-a-1-1-x.
  const p = plan("ticket", [agent("a", "Lead one.", { helpers: ON, exits: [exit("a-1")] }), agent("a-1", "Lead two.", { helpers: ON })]);
  const { id } = startRun(w.home, p, { project: w.projectDir });
  assert.equal(await w.settled(id), "done", w.record(id).reason);

  const one = placeOf(w, id, "a-1-1-x", "a.1/~1-x");
  const two = placeOf(w, id, "a-1-1-x-2", "a-1.1/~x");
  assert.equal(turnOf(w, "Find one.").cwd, one.folder);
  assert.equal(turnOf(w, "Find two.").cwd, two.folder);
  assert.equal(git(two.folder, "branch", "--show-current"), two.branch);
  const [accepted, said] = repliesOf(turnOf(w, "Lead two.").calls)[0]!;
  assert.ok(accepted && said?.includes(`It works in ${two.folder} on the branch ${two.branch}, made from your last commit.`), said);
  assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, one, two]);
});

/** A ticket whose review runs the branches a and b at once. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
  parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
  agent("report", "Report."),
]);

const REVIEWS = [
  { match: "Review A\\.$", calls: [handoff("A done.")] },
  { match: "Review B\\.$", calls: [handoff("B done.")] },
  { match: "Report\\.$", calls: [handoff("Reported.")] },
];

/** Makes the git branch outside in the project, with a commit of its own that main lacks, as a person or another program could. Gives that commit. */
function outside(w: World): string {
  git(w.projectDir, "checkout", "--quiet", "-b", "outside");
  writeFileSync(join(w.projectDir, "mine.txt"), "mine\n");
  git(w.projectDir, "add", "mine.txt");
  git(w.projectDir, "commit", "--quiet", "-m", "mine");
  git(w.projectDir, "checkout", "--quiet", "main");
  return git(w.projectDir, "rev-parse", "outside");
}

/** The folders of the worktrees that have the git branch `branch` checked out. */
const checkouts = (w: World, branch: string): string[] =>
  git(w.projectDir, "worktree", "list", "--porcelain")
    .split("\n\n")
    .filter((one) => one.split("\n").includes(`branch refs/heads/${branch}`))
    .map((one) => one.split("\n")[0]!);

/**
 * Checks that branch b of the ticket worked on <run>-review-1-b-2, since the git branch `taken` of
 * its first name was made outside the run, and that `taken` still points at the commit `mine` and
 * is checked out nowhere, after the run and after discard.
 */
async function heldByOutside(w: World, id: string, taken: string, mine: string): Promise<void> {
  const a = placeOf(w, id, "review-1-a", "review.1/a");
  const b = placeOf(w, id, "review-1-b-2", "review.1/b");
  assert.equal(turnOf(w, "Review B.").cwd, b.folder, "branch b works in the worktree of the next number");
  assert.equal(git(b.folder, "branch", "--show-current"), b.branch);
  assert.equal(existsSync(join(b.folder, "mine.txt")), false, "branch b starts from the run's folder, not from the outside branch");
  assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, a, b], "no line of the record names the outside branch");
  assert.equal(git(w.projectDir, "rev-parse", `refs/heads/${taken}`), mine, "the outside branch still points at its own commit");
  assert.deepEqual(checkouts(w, taken), [], "no worktree has the outside branch checked out");

  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  assert.equal(git(w.projectDir, "rev-parse", `refs/heads/${taken}`), mine, "discard leaves the outside branch and its commit");
  assert.equal(git(w.projectDir, "branch", "--list", b.branch), "", "discard deletes the branch the run made");
  assert.equal(existsSync(b.folder), false, "discard removes the worktree the run made");
}

test("a git branch the run did not make holds its name: the branch's worktree takes -2, and the outside branch keeps its commit after the run and after discard", async (t) => {
  const w = world(t);
  w.rules([{ match: "Implement the ticket\\.$", calls: [{ tool: "Bash", args: { command: waitFor(w, "go") } }, handoff("Implemented.")] }, ...REVIEWS]);
  const mine = outside(w);
  const { id } = startRun(w.home, TICKET, { project: w.projectDir });
  // While the implement step works, another program makes a git branch of branch b's worktree's name.
  const taken = `sous/${id}-review-1-b`;
  git(w.projectDir, "branch", taken, "outside");
  release(w, "go");
  assert.equal(await w.settled(id), "done", w.record(id).reason);
  await heldByOutside(w, id, taken, mine);
});

test("a new worktree never takes up a git branch made after the run named it and before git made it: git refuses the branch, and the worktree takes -2", async (t) => {
  const w = world(t, [{ match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] }, ...REVIEWS]);
  const mine = outside(w);
  // Right after the record names branch b's worktree, another program makes a git branch of that name.
  const vars = { NODE_OPTIONS: `--import ${BRANCHER}`, SOUS_TEST_BRANCH_MATCH: `"branch": ?"(sous/[^"]*-review-1-b)"`, SOUS_TEST_BRANCH_FROM: "outside", SOUS_TEST_BRANCH_REPO: w.projectDir };
  const { id } = withEnv(vars, () => startRun(w.home, TICKET, { project: w.projectDir }));
  assert.equal(await w.settled(id), "done", w.record(id).reason);
  await heldByOutside(w, id, `sous/${id}-review-1-b`, mine);
});
