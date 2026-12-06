// The avatar line of an agent file: a Claude file's front matter and a Codex file's TOML set the
// avatar a run stores in run.json and shows on the page's JSON, a run from before the line picks
// from the agent's name, and sous check names a bad line without sous run refusing it.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Avatar, Run } from "@sous-run/view";
import { homeOf, runOf as runView } from "../src/api.js";
import { pickAvatar } from "../src/avatar.js";
import { ensureHome, homePaths } from "../src/home.js";
import { createRun, runPaths } from "../src/store.js";
import { teamOfNames } from "../src/workflow.js";
import { handoff, recordOf, runToEnd, start, world, type World } from "./helpers/world.js";

const COLORS = "sage, lavender, teal, rose, olive, sand, slate, stone";

/** A one-member team's rule: hand the work to done. */
const DONE_RULES = [{ calls: [handoff("Finished.")], answer: "Done." }];

/** The Run of a run in the world's home. */
function runIn(w: World, id: string): Run {
  const run = runView(homePaths(w.home), id);
  assert.ok(run, `run ${id} reads`);
  return run;
}

/** Checks that the member's avatar is the same in run.json, on the run's member, in the run's avatars and in its home row. */
function assertShown(w: World, id: string, member: string, agent: string, avatar: Avatar): void {
  assert.deepEqual(recordOf(w, id).agents[member]?.avatar, avatar, "run.json agents keeps the avatar");
  const run = runIn(w, id);
  assert.deepEqual(run.members.find((m) => m.name === member)?.avatar, avatar, "the run's member shows it");
  assert.deepEqual(run.avatars, [{ member, agent, avatar }], "the run's avatars show it");
  const row = homeOf(homePaths(w.home), w.projectDir).runs.find((r) => r.id === id);
  assert.deepEqual(row?.avatars, [{ member, agent, avatar }], "the home row shows it");
}

test("a Claude file's avatar line lands on run.json and on the run's member and avatars", async (t) => {
  const w = world(t, DONE_RULES);
  w.agent("reviewer", "---\nname: reviewer\navatar: { shape: hex, color: stone }\n---\nYou review.\n");
  const { id } = await runToEnd(w, "--team", "reviewer", "Review the change.");
  assertShown(w, id, "reviewer", "reviewer", { shape: "hex", color: "stone", picked: { shape: false, color: false } });
});

test("a Codex file's avatar line lands on run.json and on the run's member and avatars", async (t) => {
  const w = world(t, DONE_RULES);
  w.agent("writer", 'developer_instructions = "You write."\navatar = { shape = "drop", color = "rose" }\n', "codex");
  const { id } = await runToEnd(w, "--team", "writer", "Write the notes.");
  assertShown(w, id, "writer", "writer", { shape: "drop", color: "rose", picked: { shape: false, color: false } });
});

test("a half-bad line shows its good shape and a color picked from the name on the run", async (t) => {
  const w = world(t, DONE_RULES);
  w.agent("painter", "---\navatar: { shape: square, color: pink }\n---\nYou paint.\n");
  const { id } = await runToEnd(w, "--team", "painter", "Paint the fence.");
  assertShown(w, id, "painter", "painter", { shape: "square", color: pickAvatar("painter").color, picked: { shape: false, color: true } });
});

test("a run.json agent with no avatar field shows the pick from the agent's name, and one with the field shows it", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-agent-avatar-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = ensureHome(homePaths(join(dir, "home")));
  const { team } = teamOfNames(["author", "checker"]);
  assert.ok(team);
  team.members.checker!.agent = "billing-checker";
  const stored: Avatar = { shape: "hex", color: "stone", picked: { shape: false, color: false } };
  createRun(runPaths(home, "r-old"), {
    id: "r-old",
    status: "done",
    createdAt: "2026-12-05T10:00:00.000Z",
    projectDir: dir,
    folder: dir,
    place: "folder",
    inputs: {},
    brief: "Check the invoices.",
    team,
    agents: { author: { program: "claude", file: join(dir, "author.md"), avatar: stored }, checker: { program: "claude", file: join(dir, "billing-checker.md") } },
  });
  const run = runView(home, "r-old");
  assert.ok(run);
  assert.deepEqual(
    run.members.map((m) => [m.name, m.avatar]),
    [
      ["author", stored],
      ["checker", pickAvatar("billing-checker")],
    ],
  );
  assert.deepEqual(run.avatars, [
    { member: "author", agent: "author", avatar: stored },
    { member: "checker", agent: "billing-checker", avatar: pickAvatar("billing-checker") },
  ]);
});

test("sous check of a workflow names a member's bad avatar line, and sous run still starts it", async (t) => {
  const w = world(t, DONE_RULES);
  w.agent("painter", "---\navatar: { shape: square, color: pink }\n---\nYou paint.\n");
  w.workflow("paint", ["---", "name: paint", "start: lead", "team:", "  lead:", "    agent: painter", "    to: [done]", "---", "Paint the fence.", ""].join("\n"));
  const file = join(w.projectDir, ".claude", "agents", "painter.md");

  const checked = await w.sous("check", "paint");
  assert.equal(checked.code, 1, checked.stdout + checked.stderr);
  assert.ok((checked.stdout + checked.stderr).includes(`${file}: avatar color "pink" is not one of ${COLORS}.`), checked.stdout + checked.stderr);

  const id = await start(w, "paint");
  assert.equal(recordOf(w, id).agents.lead?.avatar?.shape, "square", "the run started with the line's good shape");
});

test("sous check of an agent with no workflow of that name says a good file is fine and names a bad file's problem", async (t) => {
  const w = world(t);
  w.agent("reviewer", "---\navatar: { shape: hex, color: stone }\n---\nYou review.\n");
  w.agent("painter", "---\navatar: { shape: square, color: pink }\n---\nYou paint.\n");
  w.agent("writer", 'developer_instructions = "You write."\navatar = "red"\n', "codex");

  const fine = await w.sous("check", "reviewer");
  assert.equal(fine.code, 0, fine.stdout + fine.stderr);
  assert.equal(fine.stdout.trim(), `${join(w.projectDir, ".claude", "agents", "reviewer.md")} is fine.`);

  const bad = await w.sous("check", "painter");
  assert.equal(bad.code, 1, bad.stdout + bad.stderr);
  assert.ok((bad.stdout + bad.stderr).includes(`${join(w.projectDir, ".claude", "agents", "painter.md")}: avatar color "pink" is not one of ${COLORS}.`), bad.stdout + bad.stderr);

  const codex = await w.sous("check", "writer");
  assert.equal(codex.code, 1, codex.stdout + codex.stderr);
  assert.ok((codex.stdout + codex.stderr).includes(`${join(w.projectDir, ".codex", "agents", "writer.toml")}: avatar must be { shape, color }.`), codex.stdout + codex.stderr);
});

test("sous check of a name that is no workflow and no agent keeps its message and exit code", async (t) => {
  const w = world(t);
  const none = await w.sous("check", "nobody");
  assert.equal(none.code, 2, none.stdout + none.stderr);
  assert.match(none.stderr, /There is no workflow nobody in \.sous\/workflows or /);
});
