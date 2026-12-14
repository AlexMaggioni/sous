// A worker killed while it makes the worktree of a parallel step's branch or of an approved helper
// with place: worktree, on the fakes with a real worker process (design 8.2, 8.3 and decisions 122
// and 124). The make writes the record's line, which names the frame that holds the worktree, then
// makes the git branch, then adds the worktree on it, then writes the state's. A helper under ask
// has its line from the moment its approval is asked, marked unmade, and the make first writes the
// line without that mark. A kill before or after any of those steps, also one that left the git
// branch with no folder, resumes: the resume takes up the line, the branch and the folder it finds
// for that frame, and the run ends done with one worktree and one line per branch or helper. The
// branch the killed make left is the run's own, so the resume works on it, never on a numbered
// one, and discard then leaves no git branch of the run. A worktree numbered -2, since another
// frame holds its name, resumes to that numbered name. A later frame of the same name never takes
// up the worktree a killed make left for another frame, and a resume never adds a second checkout
// of a git branch that a worktree outside the run has checked out.

import assert from "node:assert/strict";
import { existsSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approveRun, resumeRun } from "../src/control.js";
import { readEvents } from "../src/events.js";
import { alive } from "../src/lock.js";
import { startRun } from "../src/dispatch.js";
import { discardRun, shownStatus } from "../src/runs.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, withEnv, world, type FakeCallRule, type World } from "./helpers/world.js";

// File URLs, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;
const BRANCH_KILLER = new URL("./helpers/kill-after-branch.mjs", import.meta.url).href;

/** Where the kill comes, as the variables of the kill helper, for the worktree whose git branch ends with `name`. */
interface Point {
  label: string;
  vars: (name: string) => Record<string, string>;
  /** The kill helper, kill-after-save.mjs when left out. */
  hook?: string;
  /** What the kill left: the record's line that says the make began, the git branch, and the worktree git lists on it. */
  left: { line: boolean; branch: boolean; worktree: boolean };
  /** True when the test deletes the worktree's folder after the kill, so only the git branch is left. */
  noFolder?: true;
}

/** The saves of run.json and state.json that first name the git branch ending with `name`, as a regular expression. */
const naming = (name: string) => `"branch": ?"sous/[^"]*-${name}"`;

/** The saves of run.json whose line of the git branch ending with `name` says the make began: the line has its frame and no mark after it, as a regular expression. */
const making = (name: string) => `${naming(name)},\\s*"frame": ?"[^"]*"\\s*}`;

const POINTS: Point[] = [
  {
    label: "before the record lists the worktree to make",
    vars: (name) => ({ SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_MATCH: making(name), SOUS_TEST_KILL_BEFORE: "1" }),
    left: { line: false, branch: false, worktree: false },
  },
  {
    label: "after the record lists the worktree to make, before git makes it",
    vars: (name) => ({ SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_MATCH: making(name) }),
    left: { line: true, branch: false, worktree: false },
  },
  {
    label: "after git makes the branch, before git adds the worktree on it",
    vars: (name) => ({ SOUS_TEST_KILL_BRANCH: `-${name}$` }),
    hook: BRANCH_KILLER,
    left: { line: true, branch: true, worktree: false },
  },
  {
    label: "after git makes the worktree, before the state has it",
    vars: (name) => ({ SOUS_TEST_KILL_MATCH: naming(name), SOUS_TEST_KILL_BEFORE: "1" }),
    left: { line: true, branch: true, worktree: true },
  },
  {
    label: "with the git branch made and its folder gone, before the state has it",
    vars: (name) => ({ SOUS_TEST_KILL_MATCH: naming(name), SOUS_TEST_KILL_BEFORE: "1" }),
    left: { line: true, branch: true, worktree: true },
    noFolder: true,
  },
  { label: "after the state has the worktree", vars: (name) => ({ SOUS_TEST_KILL_MATCH: naming(name) }), left: { line: true, branch: true, worktree: true } },
];

/** The variables that start a worker with the kill of `point`, for the worktree whose git branch ends with `name`. */
const killing = (point: Point, name: string): Record<string, string> => ({ NODE_OPTIONS: `--import ${point.hook ?? KILLER}`, ...point.vars(name) });

/** The record's line of the worktree and git branch named `name` after the run's id, which the frame `frame` holds (decision 122). */
function placeOf(w: World, id: string, name: string, frame: string): { folder: string; branch: string; frame: string } {
  return { folder: join(w.home.worktrees, `${id}-${name}`), branch: `sous/${id}-${name}`, frame };
}

/** The one turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string) {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

/**
 * Waits for the killed worker, checks what the kill left of the worktree, and deletes its folder when
 * the point asks for it. With `asked`, the worktree is an approved helper's, whose line holds its
 * name, marked unmade, from the moment its approval was asked (decision 124).
 */
async function afterKill(w: World, id: string, pid: number, point: Point, place: { folder: string; branch: string; frame: string }, asked = false): Promise<void> {
  await w.until("the worker to be killed", () => !alive(pid), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  const lines = w.record(id).worktrees.filter((one) => one.branch === place.branch);
  assert.deepEqual(
    lines,
    point.left.line ? [place] : asked ? [{ ...place, unmade: true }] : [],
    point.left.line ? "the kill came after the record listed the worktree to make" : "the kill came before the record listed the worktree to make",
  );
  assert.equal(git(w.projectDir, "branch", "--list", place.branch).replace(/^[*+ ]+/, ""), point.left.branch ? place.branch : "", point.left.branch ? "the kill came after git made the branch" : "the kill came before git made the branch");
  const listed = git(w.projectDir, "worktree", "list", "--porcelain").split("\n").includes(`branch refs/heads/${place.branch}`);
  assert.equal(listed, point.left.worktree, point.left.worktree ? "the kill came after git added the worktree" : "the kill came before git added the worktree");
  assert.equal(existsSync(place.folder), point.left.worktree, point.left.worktree ? "the worktree's folder is there" : "the worktree's folder is not there yet");
  if (point.noFolder) rmSync(place.folder, { recursive: true, force: true });
}

/** Discards the run, and checks that it leaves no git branch and no worktree of the run. */
async function discarded(w: World, id: string): Promise<void> {
  await discardRun(w.home, id);
  assert.equal(git(w.projectDir, "branch", "--list", `sous/${id}*`), "", "discard leaves no git branch of the run");
  assert.deepEqual(readdirSync(w.home.worktrees), [], "discard leaves no worktree of the run");
}

/** A ticket whose review runs the branches a and b at once. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
  parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
  agent("report", "Report."),
]);

for (const point of POINTS) {
  test(`a kill ${point.label}, for the worktree of a parallel step's branch, resumes to done with each worktree once, and discard leaves no branch of the run`, async (t) => {
    const w = world(t, [
      { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
      { match: "Review A\\.$", calls: [handoff("A done.")] },
      { match: "Review B\\.$", calls: [handoff("B done.")] },
      { match: "^Continue the task\\.$", calls: [handoff("Resumed.")] },
      { match: "Report\\.$", calls: [handoff("Reported.")] },
    ]);
    const { id, pid } = withEnv(killing(point, "review-1-b"), () => startRun(w.home, TICKET, { project: w.projectDir }));
    const a = placeOf(w, id, "review-1-a", "review.1/a");
    const b = placeOf(w, id, "review-1-b", "review.1/b");
    await afterKill(w, id, pid!, point, b);

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, a, b]);
    assert.equal(turnOf(w, "Review B.").cwd, b.folder);
    assert.equal(git(b.folder, "branch", "--show-current"), b.branch);
    await discarded(w, id);
  });
}

/** A ticket of one step whose agent asks the person before each helper. */
const ASKS = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: { mode: "ask", max: 2, depth: 2 } })]);

/** A call of the tool start of a helper with a worktree of its own. */
const START: FakeCallRule = { tool: "start", args: { name: "scout", prompt: "Find the parser.", place: "worktree" } };

for (const point of POINTS) {
  test(`a kill ${point.label}, for the worktree of an approved helper with place worktree, resumes to done with the worktree once, and discard leaves no branch of the run`, async (t) => {
    const w = world(t, [
      { match: "Implement the ticket\\.$", calls: [START] },
      { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
      { match: "The helper scout is done", calls: [handoff("Done.")] },
    ]);
    const { id } = startRun(w.home, ASKS, { project: w.projectDir });
    assert.equal(await w.settled(id), "waiting");
    withEnv(killing(point, "implement-1-scout"), () => approveRun(w.home, id, {}));
    const scout = placeOf(w, id, "implement-1-scout", "implement.1/~scout");
    await afterKill(w, id, w.record(id).pid!, point, scout, true);

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    assert.equal(w.record(id).result, "Done.");
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, scout]);
    assert.equal(turnOf(w, "Find the parser.").cwd, scout.folder);
    assert.equal(git(scout.folder, "branch", "--show-current"), scout.branch);
    await discarded(w, id);
  });
}

/** Two parallel steps whose branches' worktree names come out the same: r.1/1-x and r-1.1/x both give <run>-r-1-1-x (decision 122). */
const SAME = plan("ticket", [
  parallel("r", [agent("1-x", "Do one.")], { exits: [exit("r-1")] }),
  parallel("r-1", [agent("x", "Do two.")], { exits: [exit("report")] }),
  agent("report", "Report."),
]);

for (const point of POINTS) {
  test(`a kill ${point.label}, for a branch's worktree numbered -2 since another frame holds its name, resumes to that numbered worktree`, async (t) => {
    const w = world(t, [
      { match: "Do one\\.$", calls: [handoff("One.")] },
      { match: "Do two\\.$", calls: [handoff("Two.")] },
      { match: "^Continue the task\\.$", calls: [handoff("Resumed.")] },
      { match: "Report\\.$", calls: [handoff("Reported.")] },
    ]);
    const { id, pid } = withEnv(killing(point, "r-1-1-x-2"), () => startRun(w.home, SAME, { project: w.projectDir }));
    const one = placeOf(w, id, "r-1-1-x", "r.1/1-x");
    const two = placeOf(w, id, "r-1-1-x-2", "r-1.1/x");
    await afterKill(w, id, pid!, point, two);

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, one, two]);
    assert.equal(turnOf(w, "Do one.").cwd, one.folder);
    assert.equal(turnOf(w, "Do two.").cwd, two.folder);
    assert.equal(git(two.folder, "branch", "--show-current"), two.branch);
  });
}

const ON = { mode: "on", max: 2, depth: 2 } as const;

/** Two helpers whose worktree names come out the same: a.1/~1-x and a-1.1/~x both give <run>-a-1-1-x (decision 122). The second waits for the person. */
const HELPERS = plan("ticket", [
  agent("a", "Lead one.", { helpers: ON, exits: [exit("a-1")] }),
  agent("a-1", "Lead two.", { helpers: { mode: "ask", max: 2, depth: 2 } }),
]);

for (const point of POINTS) {
  test(`a kill ${point.label}, for an approved helper's worktree numbered -2 since another frame holds its name, resumes to that numbered worktree`, async (t) => {
    const w = world(t, [
      { match: "Lead one\\.$", calls: [{ tool: "start", args: { name: "1-x", prompt: "Find one.", place: "worktree" } }] },
      { match: "Find one\\.$", calls: [handoff("Found one.")] },
      { match: "The helper 1-x is done", calls: [handoff("Led one.")] },
      { match: "Lead two\\.$", calls: [{ tool: "start", args: { name: "x", prompt: "Find two.", place: "worktree" } }] },
      { match: "Find two\\.$", calls: [handoff("Found two.")] },
      { match: "The helper x is done", calls: [handoff("Done.")] },
    ]);
    const { id } = startRun(w.home, HELPERS, { project: w.projectDir });
    assert.equal(await w.settled(id), "waiting");
    const one = placeOf(w, id, "a-1-1-x", "a.1/~1-x");
    const two = placeOf(w, id, "a-1-1-x-2", "a-1.1/~x");
    const approval = readEvents(w.run(id)).find((event) => event.kind === "approval");
    assert.ok(approval?.kind === "approval" && approval.text.includes(`on the new branch ${two.branch}, made from`), "the approval names the numbered branch");
    withEnv(killing(point, "a-1-1-x-2"), () => approveRun(w.home, id, {}));
    await afterKill(w, id, w.record(id).pid!, point, two, true);

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    assert.equal(w.record(id).result, "Done.");
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, one, two]);
    assert.equal(turnOf(w, "Find one.").cwd, one.folder);
    assert.equal(turnOf(w, "Find two.").cwd, two.folder);
    assert.equal(git(two.folder, "branch", "--show-current"), two.branch);
  });
}

test("a kill in the make of a helper's worktree at its start leaves that worktree to the helper, so a later branch of the same name never takes it up and gets -2", async (t) => {
  const w = world(t, [
    { match: "Lead\\.$", calls: [{ tool: "start", args: { name: "1-x", prompt: "Find one.", place: "worktree" } }] },
    { match: "Find one\\.$", calls: [handoff("Found one.")] },
    { match: "^Continue the task\\.$", calls: [handoff("Led.")] },
    { match: "Do two\\.$", calls: [handoff("Two.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  // The helper a.1/~1-x and the branch a-1.1/x both give <run>-a-1-1-x.
  const p = plan("ticket", [
    agent("a", "Lead.", { helpers: ON, exits: [exit("a-1")] }),
    parallel("a-1", [agent("x", "Do two.")], { exits: [exit("report")] }),
    agent("report", "Report."),
  ]);
  const point = POINTS.find((one) => one.label === "after git makes the worktree, before the state has it")!;
  const { id, pid } = withEnv(killing(point, "a-1-1-x"), () => startRun(w.home, p, { project: w.projectDir }));
  const helper = placeOf(w, id, "a-1-1-x", "a.1/~1-x");
  const branch = placeOf(w, id, "a-1-1-x-2", "a-1.1/x");
  await afterKill(w, id, pid!, point, helper);

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "done", w.record(id).reason);
  assert.equal(turnOf(w, "Do two.").cwd, branch.folder, "the branch works in its own worktree, not in the one the helper's start left");
  assert.equal(git(branch.folder, "branch", "--show-current"), branch.branch);
  assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, helper, branch]);
  assert.equal(git(helper.folder, "branch", "--show-current"), helper.branch, "the helper's worktree is still on its branch");
  assert.ok(!readEvents(w.run(id)).some((event) => event.kind === "helper"), "the helper never started");
});

test("a resume never adds a second checkout of a git branch that a worktree outside the run has checked out: the run fails and names it", async (t) => {
  const w = world(t, [
    { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
    { match: "Review A\\.$", calls: [handoff("A done.")] },
    { match: "Review B\\.$", calls: [handoff("B done.")] },
    { match: "^Continue the task\\.$", calls: [handoff("Resumed.")] },
    { match: "Report\\.$", calls: [handoff("Reported.")] },
  ]);
  const point = POINTS.find((one) => one.noFolder)!;
  const { id, pid } = withEnv(killing(point, "review-1-b"), () => startRun(w.home, TICKET, { project: w.projectDir }));
  const b = placeOf(w, id, "review-1-b", "review.1/b");
  await afterKill(w, id, pid!, point, b);
  // The person checks the branch out in a worktree of their own.
  const mine = join(w.dir, "mine");
  git(w.projectDir, "worktree", "prune");
  git(w.projectDir, "worktree", "add", "--quiet", mine, b.branch);

  await resumeRun(w.home, id);
  assert.equal(await w.settled(id), "failed");
  assert.equal(w.record(id).reason, `Could not make the run's worktree in ${b.folder}: the branch ${b.branch} is checked out in ${realpathSync(mine)}.`);
  const holders = git(w.projectDir, "worktree", "list", "--porcelain")
    .split("\n\n")
    .filter((one) => one.includes(`branch refs/heads/${b.branch}\n`) || one.endsWith(`branch refs/heads/${b.branch}`))
    .map((one) => one.split("\n")[0]);
  assert.deepEqual(holders, [`worktree ${realpathSync(mine)}`], "only the person's worktree has the branch checked out");
  assert.equal(w.turns().filter((line) => promptOf(line) === "Review B.").length, 0, "the branch b never started");
});
