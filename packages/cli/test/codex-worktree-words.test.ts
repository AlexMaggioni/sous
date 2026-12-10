// A Codex member can't write the git data of the folder it works in: Codex's sandbox keeps a main
// checkout's .git read-only, and a linked worktree's git data lies outside the worktree. So a git
// command that writes, git add first, goes through an escalated request that Codex's reviewer
// judges (dynamic workflows DESIGN.md section 10). The system words of a Codex member whose folder
// is in a git repository say to ask for escalation on the first try, with no order to commit, and
// name the branch HEAD names: the run's, its own worktree's, its starter's for a helper in its
// starter's folder, the project's, or one a member switched to. On a detached HEAD they say so. A
// Claude Code member, and a Codex member in a folder with no repository, read no such line.

import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { memberPlaceId } from "../src/place.js";
import { firstHelper, firstStarts, handoff, recordOf, start, startCall, workflowText, world, type World } from "./helpers/world.js";

/** What a Codex member reads of git: in a linked worktree or the project's own checkout, on a branch or a detached HEAD. */
function limit(where: "worktree" | "checkout", branch: string | undefined): string {
  const data = where === "worktree" ? "which lies outside the worktree" : "which Codex keeps read-only";
  const head = branch === undefined ? "The folder you work in has a detached HEAD, on no branch." : `The folder you work in is on the branch ${branch}.`;
  return `Codex's sandbox lets you write the folder you work in but not its git data, ${data}. Ask for escalated permissions on the first try of each git command that writes, such as git add, commit, branch, tag, stash or rebase. Codex's reviewer judges each such request. ${head}`;
}

/**
 * The system text of each turn of the member, by the line that names it. A Codex agent file's
 * instructions come before sous's lines, so the line may not start the text.
 */
const systems = (w: World, member: string) =>
  w
    .turns()
    .map((turn) => turn.system ?? "")
    .filter((system) => new RegExp(`^You are ${member},`, "m").test(system));

test("a Codex member reads the branch of its run's worktree or of its own, and a Claude Code member reads no limit", async (t) => {
  const w = world(t);
  w.workflow(
    "pair",
    workflowText(
      ["start: lead", "team:", "  lead:", "    to: [coder]", "  coder:", "    harness: codex", "    to: [solo]", "  solo:", "    harness: codex", "    place: worktree", "    to: [done]"],
      "Port the parser.",
    ),
  );
  w.rules([
    { system: "You are lead,", match: "^Port the parser\\.$", calls: [handoff("Write it.", "coder")], answer: "Done." },
    { system: "You are coder,", match: "Write it\\.$", calls: [handoff("Check it.", "solo")], answer: "Done." },
    { system: "You are solo,", match: "Check it\\.$", calls: [handoff("Ported.", "done")], answer: "Done." },
  ]);

  const id = await start(w, "pair");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  const branch = recordOf(w, id).branch!;
  assert.equal(branch, `sous/${id}`);
  const [lead] = systems(w, "lead");
  const [coder] = systems(w, "coder");
  const [solo] = systems(w, "solo");
  assert.ok(coder?.includes(limit("worktree", branch)), coder);
  assert.ok(solo?.includes(limit("worktree", `sous/${memberPlaceId(id, "solo")}`)), solo);
  assert.equal(lead?.includes("Codex's sandbox"), false, lead);
});

test("a Codex helper in its starter's worktree reads its starter's branch", async (t) => {
  const w = world(t);
  w.rules([
    { system: "You are agent,", match: "^Ask Codex\\.$", calls: [startCall({ name: "p-codex", prompt: "Propose a cache.", set: ["harness=codex"] })], answer: "Started." },
    { system: "You are p-codex,", match: "Propose a cache\\.$", calls: [handoff("Cache it by key.")], answer: "Done." },
    { system: "You are agent,", match: "Cache it by key\\.$", calls: [handoff("Proposed.")], answer: "Done." },
  ]);

  const id = await start(w, "Ask Codex.");
  const [call] = await firstStarts(w, "agent");
  const helper = firstHelper(w, id, call);
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Proposed.", ended.stderr);
  assert.equal(recordOf(w, helper.id).branch, undefined, "the helper has no branch of its own");
  const [codex] = systems(w, "p-codex");
  assert.ok(codex?.includes(limit("worktree", `sous/${id}`)), codex);
});

test("a Codex member in the project's own folder reads that Codex keeps its git data read-only, and the project's branch", async (t) => {
  const w = world(t);
  w.agent("agent", 'developer_instructions = "You keep dates tidy."\n', "codex");
  w.rules([{ system: "You are agent,", match: "Tidy the dates\\.$", calls: [handoff("Tidied.")], answer: "Done." }]);

  const inWorktree = await start(w, "Tidy the dates.");
  assert.equal((await w.sous("wait", inWorktree)).stdout.trim(), "Tidied.");
  const inFolder = await start(w, "--place", "folder", "Tidy the dates.");
  assert.equal((await w.sous("wait", inFolder)).stdout.trim(), "Tidied.");
  assert.equal(recordOf(w, inFolder).branch, undefined);
  const projectBranch = w.git(w.projectDir, "symbolic-ref", "--short", "HEAD");
  const [worktreeTurn, folderTurn] = systems(w, "agent");
  assert.ok(worktreeTurn?.includes(limit("worktree", `sous/${inWorktree}`)), worktreeTurn);
  assert.ok(folderTurn?.includes(limit("checkout", projectBranch)), folderTurn);
});

test("a Codex member reads the branch its worktree's HEAD names when a member before it switched branches", async (t) => {
  const w = world(t);
  w.workflow("switch", workflowText(["start: lead", "team:", "  lead:", "    to: [coder]", "  coder:", "    harness: codex", "    to: [done]"], "Port the parser."));
  w.rules([
    { system: "You are lead,", match: "^Port the parser\\.$", run: "git switch --quiet -c port-parser", calls: [handoff("Write it.", "coder")], answer: "Done." },
    { system: "You are coder,", match: "Write it\\.$", calls: [handoff("Ported.", "done")], answer: "Done." },
  ]);

  const id = await start(w, "switch");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  assert.equal(recordOf(w, id).branch, `sous/${id}`, "the run's record keeps the branch sous made");
  const [coder] = systems(w, "coder");
  assert.ok(coder?.includes(limit("worktree", "port-parser")), coder);
});

test("a Codex member reads that its folder has a detached HEAD when a member before it detached it", async (t) => {
  const w = world(t);
  w.workflow("detach", workflowText(["start: lead", "team:", "  lead:", "    to: [coder]", "  coder:", "    harness: codex", "    to: [done]"], "Port the parser."));
  w.rules([
    { system: "You are lead,", match: "^Port the parser\\.$", run: "git switch --quiet --detach", calls: [handoff("Write it.", "coder")], answer: "Done." },
    { system: "You are coder,", match: "Write it\\.$", calls: [handoff("Ported.", "done")], answer: "Done." },
  ]);

  const id = await start(w, "detach");
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Ported.", ended.stderr);
  const [coder] = systems(w, "coder");
  assert.ok(coder?.includes(limit("worktree", undefined)), coder);
});

test("a Codex member in a folder with no git repository reads nothing of git", async (t) => {
  const w = world(t);
  w.rules([{ system: "You are agent,", match: "Tidy the dates\\.$", calls: [handoff("Tidied.")], answer: "Done." }]);
  const plain = join(w.dir, "plain");
  mkdirSync(plain);

  const started = await w.sousWith({ cwd: plain }, "run", "--set", "harness=codex", "Tidy the dates.");
  assert.equal(started.code, 0, started.stdout + started.stderr);
  assert.equal((await w.sous("wait", started.stdout.trim())).stdout.trim(), "Tidied.");
  const [agent] = systems(w, "agent");
  assert.ok(agent?.startsWith("You are agent,"), agent);
  assert.equal(agent.includes("git"), false, agent);
});
