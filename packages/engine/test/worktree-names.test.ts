// The names of the worktrees of a run's branches and helpers, on the fakes with a real worker
// process (decision 122). Ids may hold dashes, so two frames can get one name: r.1/1-x and
// r-1.1/x both give <run>-r-1-1-x. The later frame then takes the first of -2, -3 and on that no
// frame holds, so each frame works in its own worktree, on its own git branch.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/runs.js";
import { agent, exit, parallel, plan } from "./helpers/plan.js";
import { git, handoff, promptOf, repliesOf, world, type World } from "./helpers/world.js";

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
