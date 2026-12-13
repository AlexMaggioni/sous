// The project's setup and teardown scripts (design 6.9), on the fakes with a real worker process:
// setup runs in a new worktree with its variables before the first step works there, a setup that
// fails ends the run as failed with its output, a run in the project folder runs no setup, and
// teardown runs in the worktree before discard removes it.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { readEvents } from "../src/events.js";
import { startRun } from "../src/dispatch.js";
import { discardRun } from "../src/runs.js";
import { runView } from "../src/views.js";
import { agent, plan } from "./helpers/plan.js";
import { git, handoff, world, type World } from "./helpers/world.js";

const SETUP = ".sous/setup.sh";
const TEARDOWN = ".sous/teardown.sh";
const BUILD = plan("w", [agent("build", "Build it.")]);
const RULES = [{ match: "Build it", calls: [handoff("Built.")] }];

/** Writes these files into the project and commits them. */
function commit(w: World, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(w.projectDir, path)), { recursive: true });
    writeFileSync(join(w.projectDir, path), text);
    git(w.projectDir, "add", "-f", path);
  }
  git(w.projectDir, "commit", "--quiet", "-m", "Add scripts");
}

/** The run's events of the kinds script, entered and status, as [kind, phase or entry or status, code]. */
const story = (w: World, id: string) =>
  readEvents(w.run(id)).flatMap((event) => {
    if (event.kind === "script") return [[event.kind, event.phase, event.command, event.code, event.entry]];
    if (event.kind === "entered") return [[event.kind, event.entry]];
    if (event.kind === "status") return [[event.kind, event.status]];
    return [];
  });

test("setup runs in the new worktree with its variables before the first step works there", async (t) => {
  const w = world(t, RULES);
  commit(w, { [SETUP]: 'printf "%s|%s|%s|%s|%s" "$SOUS_RUN_ID" "$SOUS_PROJECT" "$SOUS_FOLDER" "$SOUS_BRANCH" "$(pwd -P)" > setup.txt\necho "set up"\n' });
  const { id, folder, branch } = startRun(w.home, BUILD, { project: w.projectDir, setup: SETUP });
  assert.equal(await w.settled(id), "done");

  assert.equal(readFileSync(join(folder, "setup.txt"), "utf8"), `${id}|${w.projectDir}|${folder}|${branch}|${realpathSync(folder)}`);
  assert.deepEqual(story(w, id), [
    ["script", "setup", SETUP, 0, undefined],
    ["entered", "build.1"],
    ["status", "done"],
  ]);
  const [script] = runView(w.home, id).scripts;
  assert.deepEqual({ ...script!, ms: 0 }, { entry: "", phase: "setup", command: SETUP, code: 0, ms: 0 });
});

test("a setup that fails ends the run as failed with its output, and no step works", async (t) => {
  const w = world(t, RULES);
  commit(w, { [SETUP]: 'echo "installing"\necho "pnpm install failed" >&2\nexit 4\n' });
  const { id } = startRun(w.home, BUILD, { project: w.projectDir, setup: SETUP });
  assert.equal(await w.settled(id), "failed");
  assert.equal(w.record(id).reason, `The setup script ${SETUP} failed with exit code 4. Its output:\n\ninstalling\npnpm install failed`);
  assert.deepEqual(w.turns(), []);
  assert.deepEqual(story(w, id), [
    ["script", "setup", SETUP, 4, undefined],
    ["status", "failed"],
  ]);
});

test("a run in the project folder runs no setup", async (t) => {
  const w = world(t, RULES);
  commit(w, { [SETUP]: "touch setup-ran.txt\n" });
  const { id } = startRun(w.home, BUILD, { project: w.projectDir, place: "folder", setup: SETUP });
  assert.equal(await w.settled(id), "done");
  assert.ok(!existsSync(join(w.projectDir, "setup-ran.txt")));
  assert.deepEqual(story(w, id), [
    ["entered", "build.1"],
    ["status", "done"],
  ]);
});

test("teardown runs in the worktree, from its copy, before discard removes it", async (t) => {
  const w = world(t, RULES);
  commit(w, { [TEARDOWN]: 'printf "%s|%s" "$SOUS_RUN_ID" "$(pwd -P)" > "$SOUS_PROJECT/../torn.txt"\n' });
  const { id, folder, branch } = startRun(w.home, BUILD, { project: w.projectDir, teardown: TEARDOWN });
  assert.equal(await w.settled(id), "done");
  const real = realpathSync(folder);
  writeFileSync(join(folder, TEARDOWN), "echo changed > \"$SOUS_PROJECT/../changed.txt\"\n");

  assert.deepEqual(await discardRun(w.home, id), { notes: [] });
  assert.equal(readFileSync(join(w.dir, "torn.txt"), "utf8"), `${id}|${real}`);
  assert.ok(!existsSync(join(w.dir, "changed.txt")), "the copy ran, not the file in the worktree");
  assert.ok(!existsSync(folder));
  assert.equal(git(w.projectDir, "branch", "--list", branch!), "");
});

test("a teardown that fails does not keep discard from removing the run", async (t) => {
  const w = world(t, RULES);
  commit(w, { [TEARDOWN]: 'echo "docker is not running" >&2\nexit 2\n' });
  const { id, folder, branch } = startRun(w.home, BUILD, { project: w.projectDir, teardown: TEARDOWN });
  assert.equal(await w.settled(id), "done");
  assert.deepEqual(await discardRun(w.home, id), { notes: [`The teardown script ${TEARDOWN} failed with exit code 2. Its output:\n\ndocker is not running`] });
  assert.ok(!existsSync(folder));
  assert.equal(git(w.projectDir, "branch", "--list", branch!), "");
  assert.ok(!existsSync(w.run(id).dir));
});
