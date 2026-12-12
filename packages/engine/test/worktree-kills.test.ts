// A worker killed while it makes the worktree of a parallel step's branch or of an approved helper
// with place: worktree, on the fakes with a real worker process (design 8.2, 8.3 and decision 122).
// The make adds the git branch and the folder, then the record's line, then the state's. A kill
// after any of those writes, also one that left the git branch with no folder, resumes: the resume
// takes up the folder, the branch and the record's line it finds, and the run ends done with one
// worktree and one line per branch or helper.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approveRun, resumeRun } from "../src/control.js";
import { alive } from "../src/lock.js";
import { shownStatus, startRun } from "../src/runs.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, withEnv, world, type FakeCallRule, type World } from "./helpers/world.js";

// A file URL, so a path with a space stays one word of NODE_OPTIONS.
const KILLER = new URL("./helpers/kill-after-save.mjs", import.meta.url).href;

/** Where the kill comes, as the variables of the kill helper, for the worktree whose git branch ends with `name`. */
interface Point {
  label: string;
  vars: (name: string) => Record<string, string>;
  /** True when the test deletes the worktree's folder after the kill, so only the git branch is left. */
  noFolder?: true;
}

/** The saves of run.json and state.json that first name the git branch ending with `name`, as a regular expression. */
const naming = (name: string) => `"sous/[^"]*-${name}"`;

const POINTS: Point[] = [
  {
    label: "after the git branch and the folder are made, before the record lists them",
    vars: (name) => ({ SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_MATCH: naming(name), SOUS_TEST_KILL_BEFORE: "1" }),
  },
  {
    label: "with the git branch made and its folder gone, before the record lists them",
    vars: (name) => ({ SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_MATCH: naming(name), SOUS_TEST_KILL_BEFORE: "1" }),
    noFolder: true,
  },
  { label: "after the record lists the worktree, before the state has it", vars: (name) => ({ SOUS_TEST_KILL_FILE: "run.json", SOUS_TEST_KILL_MATCH: naming(name) }) },
  { label: "after the state has the worktree", vars: (name) => ({ SOUS_TEST_KILL_MATCH: naming(name) }) },
];

/** The worktree and git branch named `name` after the run's id (decision 122). */
function placeOf(w: World, id: string, name: string): { folder: string; branch: string } {
  return { folder: join(w.home.worktrees, `${id}-${name}`), branch: `sous/${id}-${name}` };
}

/** The one turn whose step prompt is `prompt`. */
function turnOf(w: World, prompt: string) {
  const found = w.turns().filter((line) => promptOf(line) === prompt);
  assert.equal(found.length, 1, `one turn of ${prompt}`);
  return found[0]!;
}

/** Waits for the killed worker, checks where the kill left the worktree, and deletes its folder when the point asks for it. */
async function afterKill(w: World, id: string, pid: number, point: Point, name: string): Promise<void> {
  await w.until("the worker to be killed", () => !alive(pid), 15_000);
  assert.equal(shownStatus(w.record(id)), "interrupted");
  const place = placeOf(w, id, name);
  assert.equal(git(w.projectDir, "branch", "--list", place.branch).replace(/^[*+ ]+/, ""), place.branch, "the kill came after git made the branch");
  if (point.noFolder) rmSync(place.folder, { recursive: true, force: true });
}

/** A ticket whose review runs the branches a and b at once. */
const TICKET = plan("ticket", [
  agent("implement", "Implement the ticket.", { exits: [exit("review")] }),
  parallel("review", [agent("a", "Review A."), agent("b", "Review B.")], { exits: [exit("report")] }),
  agent("report", "Report."),
]);

for (const point of POINTS) {
  test(`a kill ${point.label}, for the worktree of a parallel step's branch, resumes to done with each worktree once`, async (t) => {
    const w = world(t, [
      { match: "Implement the ticket\\.$", calls: [handoff("Implemented.")] },
      { match: "Review A\\.$", calls: [handoff("A done.")] },
      { match: "Review B\\.$", calls: [handoff("B done.")] },
      { match: "^Continue the task\\.$", calls: [handoff("Resumed.")] },
      { match: "Report\\.$", calls: [handoff("Reported.")] },
    ]);
    const { id, pid } = withEnv({ NODE_OPTIONS: `--import ${KILLER}`, ...point.vars("review-1-b") }, () => startRun(w.home, TICKET, { project: w.projectDir }));
    await afterKill(w, id, pid!, point, "review-1-b");

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    const a = placeOf(w, id, "review-1-a");
    const b = placeOf(w, id, "review-1-b");
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, a, b]);
    assert.equal(turnOf(w, "Review B.").cwd, b.folder);
    assert.equal(git(b.folder, "branch", "--show-current"), b.branch);
  });
}

/** A ticket of one step whose agent asks the person before each helper. */
const ASKS = plan("ticket", [agent("implement", "Implement the ticket.", { helpers: { mode: "ask", max: 2, depth: 2 } })]);

/** A call of the tool start of a helper with a worktree of its own. */
const START: FakeCallRule = { tool: "start", args: { name: "scout", prompt: "Find the parser.", place: "worktree" } };

for (const point of POINTS) {
  test(`a kill ${point.label}, for the worktree of an approved helper with place worktree, resumes to done with the worktree once`, async (t) => {
    const w = world(t, [
      { match: "Implement the ticket\\.$", calls: [START] },
      { match: "Find the parser\\.$", calls: [handoff("Found it.")] },
      { match: "The helper scout is done", calls: [handoff("Done.")] },
    ]);
    const { id } = startRun(w.home, ASKS, { project: w.projectDir });
    assert.equal(await w.settled(id), "waiting");
    withEnv({ NODE_OPTIONS: `--import ${KILLER}`, ...point.vars("implement-1-scout") }, () => approveRun(w.home, id, {}));
    await afterKill(w, id, w.record(id).pid!, point, "implement-1-scout");

    await resumeRun(w.home, id);
    assert.equal(await w.settled(id), "done", w.record(id).reason);
    assert.equal(w.record(id).result, "Done.");
    const scout = placeOf(w, id, "implement-1-scout");
    assert.deepEqual(w.record(id).worktrees, [{ folder: join(w.home.worktrees, id), branch: `sous/${id}` }, scout]);
    assert.equal(turnOf(w, "Find the parser.").cwd, scout.folder);
    assert.equal(git(scout.folder, "branch", "--show-current"), scout.branch);
  });
}
