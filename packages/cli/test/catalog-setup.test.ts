// The setup member that a user workflow's view adds, read from the agent file that made the view
// add it: the serve folder's setup agent, as runs.ts launchRun resolves it in the run's folder.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pickAvatar } from "../src/avatar.js";
import { workflowView } from "../src/catalog.js";
import { ensureHome, homePaths } from "../src/home.js";
import { git } from "./helpers/world.js";

const ENV = ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME"] as const;

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

test("a user workflow's setup member takes the serve folder's setup agent file", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "sous-catalog-setup-"));
  const user = join(dir, "user");
  const saved = ENV.map((name) => [name, process.env[name]] as const);
  process.env.HOME = user;
  process.env.CLAUDE_CONFIG_DIR = join(dir, "claude-config");
  process.env.CODEX_HOME = join(user, ".codex");
  t.after(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const project = join(dir, "billing-api");
  mkdirSync(project, { recursive: true });
  git(project, "init", "--quiet");
  const home = ensureHome(homePaths(join(dir, "sous")));
  put(join(project, ".claude", "agents", "setup.md"), ["---", "description: Sets up.", "model: haiku", "effort: low", "---", "Set up the worktree.", ""].join("\n"));
  put(join(home.workflows, "triage.md"), ["---", "start: a", "team:", "  a:", "    to: [done]", "---", "Do the work.", ""].join("\n"));

  const setup = workflowView(home, project, "triage")?.members[0];
  assert.deepEqual(JSON.parse(JSON.stringify(setup)), {
    member: "setup",
    agent: "setup",
    avatar: pickAvatar("setup"),
    agentFile: true,
    description: "Sets up.",
    model: "haiku",
    effort: "low",
    fresh: false,
    setup: true,
    to: ["a"],
  });
});
