// Story 13 in docs/features/teams/DESIGN.md: the setup agent. When a run makes a new worktree and
// the project has an agent named setup, setup runs first in that worktree, before the team. It
// hands to the person when it cannot get the tests to run, and to the team's start member when it
// can. The start member's first turn still gets the brief as its exact prompt.

import assert from "node:assert/strict";
import { copyFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { projectHasAgent } from "../src/agents.js";
import { handoff, recordOf, start, thread, world, type World } from "./helpers/world.js";

const BRIEF = "Port the parser.";

/** A project with a setup agent, and a .env that git ignores. */
function projectWithSetup(w: World): void {
  w.write(".gitignore", ".env\n");
  w.git(w.projectDir, "add", ".gitignore");
  w.git(w.projectDir, "commit", "--quiet", "-m", "Ignore .env");
  w.write(".env", "DATABASE_URL=postgres://localhost/app\n");
  w.agent("setup", "---\nname: setup\n---\nYou get worktrees ready to work in.\n");
  assert.ok(projectHasAgent("setup", w.projectDir), "the project has its own setup agent");
}

/** A command for a fake turn: writes present or absent to `file`, as .env is in the turn's folder or not. */
const lookForEnv = (file: string) => `if test -f .env; then echo present > ${JSON.stringify(file)}; else echo absent > ${JSON.stringify(file)}; fi`;

test("story 13: setup finds no .env in the new worktree, asks the person, and hands to the team once the person put it there", async (t) => {
  const w = world(t);
  projectWithSetup(w);
  const firstLook = join(w.dir, "first-look.txt");
  const secondLook = join(w.dir, "second-look.txt");
  w.rules([
    {
      system: "You are setup",
      match: "Get this new worktree ready",
      run: lookForEnv(firstLook),
      calls: [handoff("The tests need .env, and the worktree has none. Please put it there.", "person")],
      answer: "Asked.",
    },
    { system: "You are setup", match: "^The \\.env is there now\\.$", run: lookForEnv(secondLook), calls: [handoff("Ready: .env is in place and the tests run.")], answer: "Done." },
    { system: "You are agent", match: "Port the parser", calls: [handoff("Ported.")], answer: "Done." },
  ]);

  const id = await start(w, BRIEF);
  const asked = await w.sous2("wait", id);
  assert.equal(asked.code, 3, asked.stdout + asked.stderr);
  assert.equal(asked.stdout.trim(), "The tests need .env, and the worktree has none. Please put it there.");
  const folder = recordOf(w, id).folder;
  assert.equal(readFileSync(firstLook, "utf8").trim(), "absent", "setup's worktree had no .env");

  const [first] = w.turns();
  assert.equal(realpathSync(first!.cwd!), realpathSync(folder), "setup works in the run's new worktree");
  const setupPrompt = first!.texts?.at(-1) ?? first!.prompt!;
  assert.match(setupPrompt, /read the project's own instructions/i);
  assert.match(setupPrompt, /tests/);
  assert.match(setupPrompt, /person/);
  assert.ok(!first!.prompt!.includes(BRIEF), "setup readies the worktree and does not get the team's brief");

  copyFileSync(join(w.projectDir, ".env"), join(folder, ".env"));
  const told = await w.sous2("tell", id, "The .env is there now.");
  assert.equal(told.code, 0, told.stdout + told.stderr);
  assert.equal(told.stdout.trim(), "Sent to setup.");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported.");
  assert.equal(readFileSync(secondLook, "utf8").trim(), "present");

  const turns = w.turns();
  assert.equal(turns.length, 3);
  assert.equal(turns[1]!.sessionId, first!.sessionId, "setup goes on in its session with the person's answer");
  const team = turns[2]!;
  assert.equal(team.texts?.at(-1) ?? team.prompt, BRIEF, "the start member's first turn gets the brief as its exact prompt");
  assert.match(team.texts![0]!, /Ready: \.env is in place and the tests run\./, "setup's message reaches it in the note");
  assert.equal(realpathSync(team.cwd!), realpathSync(folder));

  const rows = thread(w, id).map(([seq, from, to]) => [seq, from, to]);
  assert.deepEqual(rows, [
    [1, "person", "setup"],
    [2, "setup", "person"],
    [3, "person", "setup"],
    [4, "setup", "agent"],
    [5, "person", "agent"],
    [6, "agent", "done"],
  ]);
  assert.equal(thread(w, id)[4]![3], BRIEF);
});

test("story 13: with copy: [.env] the worktree has the file, and setup hands straight to the team", async (t) => {
  const w = world(t);
  projectWithSetup(w);
  const look = join(w.dir, "look.txt");
  w.workflow("port", ["---", "copy: [.env]", "team:", "  agent:", "    to: [done]", "---", BRIEF, ""].join("\n"));
  w.rules([
    { system: "You are setup", match: "Get this new worktree ready", run: lookForEnv(look), calls: [handoff("Ready: the tests run.")], answer: "Done." },
    { system: "You are agent", match: "Port the parser", calls: [handoff("Ported.")], answer: "Done." },
  ]);

  const id = await start(w, "port");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.equal(ended.stdout.trim(), "Ported.");
  assert.equal(readFileSync(look, "utf8").trim(), "present", "setup's worktree had the .env");

  const turns = w.turns();
  assert.equal(turns.length, 2);
  assert.equal(turns[1]!.texts?.at(-1) ?? turns[1]!.prompt, BRIEF);
  assert.deepEqual(
    thread(w, id).map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "setup"],
      [2, "setup", "agent"],
      [3, "person", "agent"],
      [4, "agent", "done"],
    ],
  );
});

test("a hands-off run answers setup's question as it does any member's", async (t) => {
  const w = world(t);
  projectWithSetup(w);
  w.rules([
    { system: "You are setup", match: "Get this new worktree ready", calls: [handoff("The tests need .env. May I write one with local defaults?", "person"), handoff("Wrote .env with local defaults.")], answer: "Done." },
    { system: "You are agent", match: "Port the parser", calls: [handoff("Ported.")], answer: "Done." },
  ]);

  const id = await start(w, "--hands-off", BRIEF);
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.match(ended.stdout, /^Ported\./);
  const [setup] = w.turns();
  assert.equal(setup!.calls![0]!.reply!.isError, true);
  assert.match(setup!.calls![0]!.reply!.text!, /Nobody is available/);
});

test("a run in the project folder has no setup turn, also with a setup agent", async (t) => {
  const w = world(t);
  projectWithSetup(w);
  w.workflow("port", ["---", "place: folder", "team:", "  agent:", "    to: [done]", "---", BRIEF, ""].join("\n"));
  w.rules([{ system: "You are agent", match: "^Port the parser\\.$", calls: [handoff("Ported.")], answer: "Done." }]);

  const id = await start(w, "port");
  const ended = await w.sous2("wait", id);
  assert.equal(ended.code, 0, ended.stdout + ended.stderr);
  assert.deepEqual(
    thread(w, id).map(([seq, from, to]) => [seq, from, to]),
    [
      [1, "person", "agent"],
      [2, "agent", "done"],
    ],
  );
  assert.ok(existsSync(join(w.projectDir, ".env")));
});
