// Where sous2 finds a member's agent file outside the project: in $CLAUDE_CONFIG_DIR/agents when
// the variable is set, as Claude Code does, then in ~/.claude/agents.

import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveAgent } from "../src/agents.js";
import { handoff, world } from "./helpers/world.js";

test("an agent file in $CLAUDE_CONFIG_DIR/agents gives the member its instructions", async (t) => {
  const w = world(t, [
    { system: "You review from the config folder", calls: [handoff("Reviewed.")], answer: "Done." },
    { calls: [handoff("A plain session reviewed.")], answer: "Done." },
  ]);
  const config = join(w.dir, "claude-config");
  mkdirSync(join(config, "agents"), { recursive: true });
  writeFileSync(join(config, "agents", "reviewer.md"), "---\nname: reviewer\n---\nYou review from the config folder.\n");

  const ran = await w.sous2With({ env: { CLAUDE_CONFIG_DIR: config } }, "run", "--team", "reviewer", "--wait", "Review the change.");
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  assert.equal(ran.stdout.trim(), "Reviewed.");
  assert.match(w.turns()[0]!.system ?? "", /You review from the config folder\./);
});

test("with $CLAUDE_CONFIG_DIR set, an agent file only in ~/.claude/agents is still found", async (t) => {
  const w = world(t, [
    { system: "You check from the home folder", calls: [handoff("Checked.")], answer: "Done." },
    { calls: [handoff("A plain session checked.")], answer: "Done." },
  ]);
  // HOME is a temp folder here, and the name is the world's own, so no other test reads the file.
  const name = `checker-${w.dir.split("-").at(-1)}`;
  const file = join(homedir(), ".claude", "agents", `${name}.md`);
  mkdirSync(join(homedir(), ".claude", "agents"), { recursive: true });
  writeFileSync(file, "You check from the home folder.\n");
  t.after(() => rmSync(file, { force: true }));
  const config = join(w.dir, "empty-config");
  mkdirSync(config);

  const ran = await w.sous2With({ env: { CLAUDE_CONFIG_DIR: config } }, "run", "--team", name, "--wait", "Check the change.");
  assert.equal(ran.code, 0, ran.stdout + ran.stderr);
  assert.equal(ran.stdout.trim(), "Checked.");
  assert.match(w.turns()[0]!.system ?? "", /You check from the home folder\./);
  assert.equal(resolveAgent(name, w.projectDir).file, file, "the lookup names the file in ~/.claude/agents");
});
