// The files of a run's new worktree beyond what git gives it: the notes file, which stays out of the
// agents' commits, and the files git ignores that `copy:` in a workflow, or in the project's
// .sous/config.json, copies from the project.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readThread, type Note } from "../src/store.js";
import { handoff, recordOf, runOf, runToEnd, world, type World } from "./helpers/world.js";

/** Makes git ignore `.env` and `data/` in the project, through a .gitignore it commits. */
function ignoreLocalFiles(w: World): void {
  w.write(".gitignore", ".env\ndata/\n");
  w.git(w.projectDir, "add", ".gitignore");
  w.git(w.projectDir, "commit", "--quiet", "-m", "Ignore local files");
}

test("a commit in a run's worktree leaves the notes file out, and the person's git settings stay as they were", async (t) => {
  const w = world(t);
  // Only the agent files stay hidden here, so nothing but sous2 keeps .sous/ out of a commit.
  const exclude = join(w.projectDir, ".git", "info", "exclude");
  writeFileSync(exclude, ".claude/\n.codex/\n");
  w.rules([
    {
      match: "^Port the parser\\.$",
      files: { ".sous/notes.md": "- Kept the old parser's error messages.\n", "src.txt": "the new parser\n" },
      run: "git add -A && git commit --quiet -m 'Port the parser'",
      calls: [handoff("Ported.")],
      answer: "Done.",
    },
  ]);

  const run = await runToEnd(w, "Port the parser.");
  assert.equal(run.status, "done");
  const folder = recordOf(w, run.id).folder;
  assert.equal(w.git(folder, "log", "-1", "--format=%s"), "Port the parser", "the agent's commit went through");
  assert.equal(w.git(folder, "show", "--name-only", "--format=", "HEAD"), "src.txt", "the commit holds the agent's work and not the notes");
  assert.equal(readFileSync(join(folder, ".sous", "notes.md"), "utf8"), "- Kept the old parser's error messages.\n", "the notes stay in the worktree");
  assert.equal(readFileSync(exclude, "utf8"), ".claude/\n.codex/\n", "the repository's exclude file is as the person left it");
});

test("copy: in a workflow copies the files git ignores into the new worktree, and a missing one is a line in the thread", async (t) => {
  const w = world(t, [{ match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  ignoreLocalFiles(w);
  w.write(".env", "API_URL=http://localhost:8080\n");
  w.write("data/fixtures/users.json", '["ada"]\n');
  w.workflow("port", ["---", "copy: [.env, data/fixtures, .env.local]", "team:", "  agent:", "    to: [done]", "---", "Port the parser.", ""].join("\n"));

  const run = await runToEnd(w, "port");
  assert.equal(run.status, "done");
  const folder = recordOf(w, run.id).folder;
  assert.equal(readFileSync(join(folder, ".env"), "utf8"), "API_URL=http://localhost:8080\n");
  assert.equal(readFileSync(join(folder, "data", "fixtures", "users.json"), "utf8"), '["ada"]\n', "a folder is copied whole");
  assert.ok(!existsSync(join(folder, ".env.local")));
  const notes = readThread(runOf(w, run.id)).filter((item): item is Note => "note" in item);
  assert.deepEqual(
    notes.map((item) => item.note),
    ["The project has no .env.local, so sous2 did not copy it into the worktree."],
    "the missing file is a note from sous2 in the thread",
  );

  const status = await w.sous2("status", run.id);
  assert.match(status.stdout, /sous: The project has no \.env\.local, so sous2 did not copy it into the worktree\./);
  const log = await w.sous2("log", run.id);
  assert.match(log.stdout, /The project has no \.env\.local, so sous2 did not copy it into the worktree\./);
});

test("copy in the project's .sous/config.json copies files into the worktree of any run", async (t) => {
  const w = world(t, [{ match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);
  ignoreLocalFiles(w);
  w.write(".env", "API_URL=http://localhost:8080\n");
  w.write(".sous/config.json", JSON.stringify({ copy: [".env"] }));

  const run = await runToEnd(w, "Port the parser.");
  assert.equal(run.status, "done");
  assert.equal(readFileSync(join(recordOf(w, run.id).folder, ".env"), "utf8"), "API_URL=http://localhost:8080\n");
});

test("sous2 check refuses a copy entry outside the project", async (t) => {
  const w = world(t);
  w.workflow("port", ["---", "copy: [../secrets.env, /etc/hosts]", "team:", "  agent:", "    to: [done]", "---", "Port the parser.", ""].join("\n"));
  const checked = await w.sous2("check", "port");
  assert.equal(checked.code, 1, checked.stdout + checked.stderr);
  assert.match(checked.stdout, /\.\.\/secrets\.env/);
  assert.match(checked.stdout, /\/etc\/hosts/);
});
