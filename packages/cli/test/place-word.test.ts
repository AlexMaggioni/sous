// Stage 3 of docs/features/dynamic-workflows/DESIGN.md: one word sets where a run works.
// `sous run --place worktree|folder` and `place` on the tool start win over the workflow's `place`
// line. A worktree is branched from the starter's last commit, so `place: "worktree"` needs a git
// repository with a commit, and a folder outside one is refused for both. Since `place` is a flag
// of sous run, a workflow input named place could never be given, so `sous check` names it.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { homePaths } from "../src/home.js";
import { firstHelper, firstStarts, git, handoff, recordOf, repliesOf, runToEnd, start, startCall, startedNothing, startedText, turnsOf, workflowText, world, type World } from "./helpers/world.js";

const CONTINUE = "Continue, or hand off when you are done.";

/** The sentence of a start's reply for a helper in a new worktree. */
const worktreeSentence = (folder: string, branch: string) => `It works in ${folder} on the branch ${branch}, made from your last commit. Your uncommitted changes are not in it.`;

/** A workflow of one member, builder, that says where it works. */
const oneMember = (place: "worktree" | "folder", member = "builder") => workflowText([`place: ${place}`, `start: ${member}`, "team:", `  ${member}:`, "    to: [done]"], "Do the task.");

/** A new folder in the world that is in no git repository. */
const outsideGit = (w: World) => mkdtempSync(join(w.dir, "notes-"));

test("sous run --place folder works in the project folder, with no worktree and no branch", async (t) => {
  const w = world(t, [{ match: "^Finish it\\.$", calls: [handoff("Finished.")], answer: "Done." }]);
  const ran = await runToEnd(w, "--place", "folder", "Finish it.");
  assert.equal(ran.status, "done");
  const record = recordOf(w, ran.id);
  assert.deepEqual([record.place, record.folder, record.branch], ["folder", w.projectDir, undefined]);
  assert.deepEqual(
    w.turns().map((turn) => turn.cwd),
    [w.projectDir],
    "the turn ran in the project folder",
  );
  assert.equal(git(w.projectDir, "branch", "--list", `sous/${ran.id}`), "", "no branch was made");
});

test("sous run --place wins over the workflow's place line, both ways", async (t) => {
  const w = world(t, [{ system: "You are builder,", match: "Do the task\\.$", calls: [handoff("Done the task.", "done")], answer: "Done." }]);
  w.workflow("isolated", oneMember("folder"));
  w.workflow("inplace", oneMember("worktree"));

  const isolated = recordOf(w, (await runToEnd(w, "isolated", "--place", "worktree")).id);
  assert.deepEqual([isolated.place, isolated.folder, isolated.branch], ["worktree", join(homePaths(w.home).worktrees, isolated.id), `sous/${isolated.id}`]);
  assert.equal(git(isolated.folder, "rev-parse", "--abbrev-ref", "HEAD"), `sous/${isolated.id}`);

  const inplace = recordOf(w, (await runToEnd(w, "inplace", "--place", "folder")).id);
  assert.deepEqual([inplace.place, inplace.folder, inplace.branch], ["folder", w.projectDir, undefined]);
  assert.deepEqual(
    turnsOf(w.turns(), "builder").map((turn) => turn.cwd),
    [isolated.folder, w.projectDir],
  );
});

test("place: worktree on start branches the helper from the starter's last commit, without its uncommitted changes", async (t) => {
  const w = world(t);
  w.rules([
    {
      system: "You are agent,",
      match: "^Build the feature\\.$",
      files: { "feature.txt": "the feature\n", "draft.txt": "a draft\n" },
      run: "git add feature.txt && git commit --quiet -m 'Add the feature'",
      calls: [],
      answer: "Committed the feature.",
    },
    { system: "You are agent,", match: `^${CONTINUE.replace(/\./g, "\\.")}$`, calls: [startCall({ name: "scout", prompt: "Look at feature.txt.", place: "worktree" })], answer: "Started." },
    { system: "You are scout,", match: "Look at feature\\.txt\\.$", hold: "never-made", answer: "Done." },
  ]);

  const id = await start(w, "Build the feature.");
  await w.until("the agent's start call", () => turnsOf(w.turns(), "agent").some((turn) => turn.calls?.some((call) => call.tool === "start")));
  const call = turnsOf(w.turns(), "agent")
    .flatMap((turn) => turn.calls ?? [])
    .find((one) => one.tool === "start");
  const entry = firstHelper(w, id, call);
  const starter = recordOf(w, id);
  const helper = recordOf(w, entry.id);
  assert.deepEqual([helper.place, helper.branch], ["worktree", `sous/${helper.id}`]);
  assert.deepEqual(repliesOf([call!]), [
    [false, startedText("scout", helper.id, "a plain session on Claude Code, since no workflow or agent is named scout.", worktreeSentence(helper.folder, `sous/${helper.id}`))],
  ]);
  const commit = git(starter.folder, "rev-parse", "HEAD");
  assert.equal(git(w.projectDir, "rev-parse", `sous/${helper.id}`), commit, "the helper's branch starts at the starter's last commit");
  assert.notEqual(commit, git(w.projectDir, "rev-parse", "main"), "the starter's commit is its own, not the project's");
  assert.ok(existsSync(join(helper.folder, "feature.txt")), "the helper has the committed file");
  assert.ok(!existsSync(join(helper.folder, "draft.txt")), "the helper lacks the uncommitted file");
  await w.sous("stop", id);
});

test("place on start wins over the workflow's place line, both ways", async (t) => {
  const w = world(t);
  w.workflow("inplace", oneMember("worktree", "fixer"));
  w.workflow("isolated", oneMember("folder", "builder"));
  w.rules([
    {
      system: "You are agent,",
      match: "^Get help\\.$",
      calls: [startCall({ name: "inplace", place: "folder" }), startCall({ name: "isolated", place: "worktree" })],
      answer: "Started.",
    },
    { system: "You are (fixer|builder),", match: "Do the task\\.$", hold: "never-made", answer: "Done." },
  ]);

  const id = await start(w, "Get help.");
  const calls = await firstStarts(w, "agent");
  const starter = recordOf(w, id);
  const [inplaceEntry, isolatedEntry] = starter.helpers ?? [];
  assert.ok(inplaceEntry && isolatedEntry, `two helpers started: ${JSON.stringify(repliesOf(calls))}`);
  const inplace = recordOf(w, inplaceEntry.id);
  const isolated = recordOf(w, isolatedEntry.id);
  assert.deepEqual([inplace.place, inplace.folder, inplace.branch], ["folder", starter.folder, undefined]);
  assert.deepEqual([isolated.place, isolated.branch], ["worktree", `sous/${isolated.id}`]);
  assert.deepEqual(repliesOf(calls), [
    [false, startedText("inplace", inplace.id, "the workflow inplace with 1 member, fixer (Claude Code).", `It shares your folder ${starter.folder}.`)],
    [false, startedText("isolated", isolated.id, "the workflow isolated with 1 member, builder (Claude Code).", worktreeSentence(isolated.folder, `sous/${isolated.id}`))],
  ]);
  await w.sous("stop", id);
});

test("sous run --place worktree in a folder outside git, or in a repository with no commit, is refused, as is a word other than worktree or folder", async (t) => {
  const w = world(t, [{ match: "^Finish it\\.$", calls: [handoff("Finished.")], answer: "Done." }]);
  const notes = outsideGit(w);
  const empty = join(w.dir, "empty");
  mkdirSync(empty);
  git(empty, "init", "--quiet");
  for (const folder of [notes, empty]) {
    const refused = await w.sousWith({ cwd: folder }, "run", "--place", "worktree", "Finish it.");
    assert.deepEqual(
      [refused.code, refused.stdout, refused.stderr],
      [2, "", `sous: --place worktree needs a git repository with a commit, and ${folder} is in none. Leave --place out to work in the folder.\n`],
      folder,
    );
  }
  const wrong = await w.sous("run", "--place", "here", "Finish it.");
  assert.deepEqual([wrong.code, wrong.stdout, wrong.stderr], [2, "", "sous: --place takes worktree or folder.\n"]);
  assert.equal((await w.sous("status")).stdout.trim(), "No runs yet. Start one with sous run.");
});

test("place: worktree on start from a starter outside git is refused, as is a word other than worktree or folder, and nothing starts", async (t) => {
  const w = world(t);
  const notes = outsideGit(w);
  w.rules([
    {
      system: "You are agent,",
      match: "^Get help\\.$",
      calls: [startCall({ name: "scout", prompt: "Look around.", place: "worktree" }), startCall({ name: "scout", prompt: "Look around.", place: "here" }), handoff("Nothing started.")],
      answer: "Done.",
    },
  ]);

  const started = await w.sousWith({ cwd: notes }, "run", "Get help.");
  assert.equal(started.code, 0, started.stderr);
  const id = started.stdout.trim();
  assert.equal(recordOf(w, id).folder, notes, "the starter works in the folder");
  assert.deepEqual(repliesOf(await firstStarts(w, "agent")), [
    [true, `place: worktree needs a git repository with a commit, and ${notes} is in none. Leave \`place\` out to share the folder.`],
    [true, "`place` takes worktree or folder."],
  ]);
  await startedNothing(w, id);
});

test("sous check names a workflow input called place, which --place would take, and sous run refuses the workflow", async (t) => {
  const w = world(t);
  w.workflow("deploy", workflowText(["inputs:", "  place: { default: staging }", "start: builder", "team:", "  builder:", "    to: [done]"], "Deploy to {{place}}."));
  w.workflow("sorted", workflowText(["inputs:", "  team: { default: core }", "start: builder", "team:", "  builder:", "    to: [done]"], "Sort the {{team}} team's issues."));
  const file = join(w.projectDir, ".sous", "workflows", "deploy.md");
  const problem = "The input place has the name of a sous run flag, so --place cannot give it. Rename it.";

  const checked = await w.sous("check", "deploy");
  assert.deepEqual([checked.code, checked.stdout.trim().split("\n")], [1, [`${file} has a problem:`, `- ${problem}`]]);
  const ran = await w.sous("run", "deploy");
  assert.deepEqual([ran.code, ran.stderr], [1, `sous: ${file}:\n- ${problem}\n`]);

  const other = await w.sous("check", "sorted");
  assert.equal(other.code, 0, `an input named after another flag stays as it is: ${other.stdout}`);
});

test("POST /runs takes a place, and refuses a word other than worktree or folder", async (t) => {
  const w = world(t, [{ match: "^Write the notes\\.$", calls: [handoff("Written.")], answer: "Done." }]);
  const url = await w.serve();
  const post = async (body: unknown) => {
    const response = await fetch(new URL("/runs", url), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: response.status, json: (await response.json()) as { code: number; run?: string; err: string } };
  };

  const posted = await post({ project: w.projectDir, size: "session", prompt: "Write the notes.", place: "folder" });
  assert.equal(posted.status, 200, posted.json.err);
  const record = recordOf(w, posted.json.run!);
  assert.deepEqual([record.place, record.folder, record.branch], ["folder", w.projectDir, undefined]);

  const wrong = await post({ project: w.projectDir, size: "session", prompt: "Write the notes.", place: "here" });
  assert.deepEqual([wrong.status, wrong.json.code, wrong.json.err], [400, 2, "The place is not worktree or folder."]);
});
