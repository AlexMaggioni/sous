// A Codex member in a linked git worktree can't write the worktree's git data, which lies outside
// the folder Codex's sandbox lets it write, so a commit there goes through an escalated request
// that Codex's reviewer judges (dynamic workflows DESIGN.md section 10). Its system words say so,
// with no order to commit, and name the branch the worktree's HEAD names: the run's, its own
// worktree's, its starter's for a helper in its starter's folder, or one a member switched to. A
// Claude Code member, and a Codex member in the project's own folder, read no such line.

import assert from "node:assert/strict";
import { test } from "node:test";
import { memberPlaceId } from "../src/place.js";
import { firstHelper, firstStarts, handoff, recordOf, start, startCall, workflowText, world, type World } from "./helpers/world.js";

/** The line a Codex member in a linked worktree on this branch reads. */
const limit = (branch: string) =>
  `Codex's sandbox lets you write the worktree you work in but not its git data, which lies outside the worktree, so a git command that writes, such as commit, branch, tag, stash or rebase, needs escalated permissions. Codex's reviewer judges each such request. The worktree is on the branch ${branch}.`;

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
  assert.ok(coder?.includes(limit(branch)), coder);
  assert.ok(solo?.includes(limit(`sous/${memberPlaceId(id, "solo")}`)), solo);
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
  assert.ok(codex?.includes(limit(`sous/${id}`)), codex);
});

test("a Codex member in the project's own folder reads no limit", async (t) => {
  const w = world(t);
  w.agent("agent", 'developer_instructions = "You keep dates tidy."\n', "codex");
  w.rules([{ system: "You are agent,", match: "Tidy the dates\\.$", calls: [handoff("Tidied.")], answer: "Done." }]);

  const inWorktree = await start(w, "Tidy the dates.");
  assert.equal((await w.sous("wait", inWorktree)).stdout.trim(), "Tidied.");
  const inFolder = await start(w, "--place", "folder", "Tidy the dates.");
  assert.equal((await w.sous("wait", inFolder)).stdout.trim(), "Tidied.");
  assert.equal(recordOf(w, inFolder).branch, undefined);
  const [worktreeTurn, folderTurn] = systems(w, "agent");
  assert.ok(worktreeTurn?.includes(limit(`sous/${inWorktree}`)), worktreeTurn);
  assert.equal(folderTurn?.includes("Codex's sandbox"), false, folderTurn);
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
  assert.ok(coder?.includes(limit("port-parser")), coder);
});
