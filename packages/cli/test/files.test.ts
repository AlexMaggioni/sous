// sous check, init, doctor, catalog and skill (design 10.1 and 11): check prints the problems,
// then the warnings, and exits 1 on a problem. init writes a working workflow into an empty git
// project, which check then passes. doctor fails until the skill is installed, and skill installs,
// shows and removes the sous skill in the places of Claude Code and Codex in the command's HOME,
// in place of a copy an older sous installed there (decision 106), or of a link, or a chain of
// links, that ends at a cli package's skill folder.

import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import type { Catalog, Doctor } from "@sous-run/sdk";
import { homePaths } from "@sous-run/engine";
import { VERSION } from "./helpers/version.js";
import { git, world } from "./helpers/world.js";

const AGENT = "---\ndescription: Builds.\n---\nYou build.\n";
const GOOD = "inputs:\n  ticket: { required: true }\nsteps:\n  - id: build\n    agent: builder\n    prompt: Build {{ticket}}.\n";
const PARALLEL = "steps:\n  - id: r\n    parallel:\n      - { id: x, prompt: Do x. }\n      - { id: y, prompt: Do y. }\n";
const BAD = "steps:\n  - id: a\n    prompt: Do a.\n    to: [{ step: nowhere }, { step: done }]\n  - id: a\n    prompt: Do it again.\n";
const BAD_PROBLEMS = ["Two steps have the id a. Give each step an id of its own.", "`to` of step a names nowhere, which is no step. The steps are a, and done ends the workflow."];
const PARALLEL_WARNING = "Step r is a parallel step, and the project is no git repository with a commit. A parallel step gives each branch a worktree, which needs a git repository with a commit.";

/** Writes files into a folder of the world that is no git repository, and gives the folder. */
function plainFolder(dir: string, files: Record<string, string>): string {
  const folder = join(dir, "plain");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, ".."), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  return folder;
}

test("check prints the problems, then the warnings, exits 1 on a problem, and --json prints them as JSON", async (t) => {
  const w = await world(t);
  const cwd = plainFolder(w.dir, { ".sous/workflows/good.yaml": GOOD, ".sous/workflows/parallel.yaml": PARALLEL, ".sous/workflows/bad.yaml": BAD, ".sous/agents/builder.md": AGENT });
  const check = (...args: string[]) => w.sousWith({ cwd }, "check", ...args);

  assert.deepEqual(Object.values(await check("good")), [0, "No problems.\n", ""]);
  assert.deepEqual(Object.values(await check(".sous/workflows/good.yaml")), [0, "No problems.\n", ""]);
  assert.deepEqual(Object.values(await check("builder")), [0, "No problems.\n", ""]);
  assert.deepEqual(Object.values(await check("bad")), [1, `${BAD_PROBLEMS.join("\n")}\n`, ""]);
  assert.deepEqual(Object.values(await check("parallel")), [0, `warning: ${PARALLEL_WARNING}\n`, ""]);
  const both = plainFolder(w.dir, { ".sous/workflows/both.yaml": `${BAD}  - id: r\n    parallel:\n      - { id: x, prompt: Do x. }\n` });
  const mixed = await w.sousWith({ cwd: both }, "check", "both");
  assert.equal(mixed.code, 1);
  const lines = mixed.out.trim().split("\n");
  assert.ok(lines.length > 1 && lines.at(-1)!.startsWith("warning: Step r is a parallel step"), mixed.out);
  assert.ok(!lines[0]!.startsWith("warning:"), "the problems come first");

  const json = await check("bad", "--json");
  assert.equal(json.code, 1);
  assert.deepEqual(JSON.parse(json.out), { problems: BAD_PROBLEMS, warnings: [] });
  const warned = await check("--json", "parallel");
  assert.equal(warned.code, 0);
  assert.deepEqual(JSON.parse(warned.out), { problems: [], warnings: [PARALLEL_WARNING] });
  const nothing = await check("nothing");
  assert.equal(nothing.code, 1);
  assert.notEqual(nothing.out, "");
});

test("init in an empty git project writes the example, says the next commands, never overwrites, and check ticket passes it", async (t) => {
  const w = await world(t);
  const init = await w.sous("init");
  assert.equal(init.code, 0, init.err);
  const files = [".sous/workflows/ticket.yaml", ".sous/workflows/wrap-up.yaml", ".sous/agents/planner.md", ".sous/agents/implementer.md", ".sous/agents/reviewer.md", ".sous/scripts/tests.sh"];
  assert.equal(init.out, `sous init wrote these files:\n${files.map((file) => `  ${file}\n`).join("")}Type these next:\n  sous check ticket\n  sous run ticket --ticket "<text>"\n`);
  for (const file of files) assert.ok(existsSync(join(w.projectDir, file)), file);

  const again = await w.sous("init");
  assert.deepEqual([again.code, again.out], [0, `sous init wrote no file, since each was there already.\nType these next:\n  sous check ticket\n  sous run ticket --ticket "<text>"\n`]);

  const before = await w.sous("check", "ticket");
  assert.deepEqual(Object.values(before), [0, "warning: The last commit lacks the script .sous/scripts/tests.sh, so sous copies it from the project folder.\n", ""]);
  git(w.projectDir, "add", "-f", ".sous");
  git(w.projectDir, "commit", "--quiet", "-m", "Add the sous example");
  assert.deepEqual(Object.values(await w.sous("check", "ticket")), [0, "No problems.\n", ""]);
});

test("doctor fails until the skill is installed, and skill install, status and uninstall work in the places of Claude Code and Codex", async (t) => {
  const w = await world(t);
  const claude = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");

  const before = await w.sous("doctor");
  assert.equal(before.code, 1, before.err);
  assert.deepEqual(before.out.trim().split("\n"), [
    "git: ok",
    "Node.js: ok",
    "Claude Code: ok",
    "Codex: ok",
    "Home: ok",
    "Server: ok",
    "Skill: The sous skill is not installed for Claude Code. The sous skill is not installed for Codex. Run sous skill install.",
  ]);
  const none = await w.sous("skill", "status");
  assert.deepEqual(Object.values(none), [0, `Claude Code: none, it would be ${claude}\nCodex: none, it would be ${codex}\n`, ""]);

  // A copy an older sous installed for Claude Code, with its mark, which install replaces (decision
  // 106). sous 0.2.0 wrote the first such copies. This mark names 0.1.0, which this sous can never
  // be, so the mark install writes in its place differs from it.
  const old = "0.1.0";
  assert.notEqual(old, VERSION, "the old copy's version is not this sous's");
  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, "SKILL.md"), `---\nname: sous\n---\nThe skill of sous ${old}, with its old commands.\n`);
  writeFileSync(join(claude, ".sous.json"), `${JSON.stringify({ version: old })}\n`);
  assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, `Claude Code: ${claude}, from sous ${old}, and not the skill of this sous, ${VERSION}. Run sous skill install to update it.\nCodex: none, it would be ${codex}\n`, ""]);
  const installed = await w.sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous ${VERSION} is installed:\n  Claude Code: ${claude}\n  Codex: ${codex}\nA session that starts from now on loads it.\n`, ""]);
  for (const place of [claude, codex]) {
    assert.equal(readFileSync(join(place, "SKILL.md"), "utf8"), readFileSync(new URL("../skill/sous/SKILL.md", import.meta.url), "utf8"), `${place} holds the skill of this sous`);
    assert.deepEqual(JSON.parse(readFileSync(join(place, ".sous.json"), "utf8")), { version: VERSION });
  }
  // What the skill says a tell and a hands-off run do, as design 6.5, 6.7, 6.8 and decision 107 have
  // it, and the name it adds the MCP server under (decision 106).
  const words = readFileSync(join(claude, "SKILL.md"), "utf8").replace(/\s+/g, " ");
  for (const sentence of [
    "`tell` without a question sends a message to the step at work. It reaches the agent's running turn at its next tool call.",
    "`--hands-off` starts a run in which a question gets the reply that nobody is available, and the agent decides itself.",
    "A hands-off run can still wait for the user, on an approval, or when sous asks about a step that ended three turns in a row without calling handoff.",
    "An approval still waits for the user in a run with an overseer, and so does a question the overseer leaves three turns in a row with no answer.",
    "Add it once with `claude mcp add sous -- sous mcp`.",
  ])
    assert.ok(words.includes(sentence), sentence);
  const status = await w.sous("skill", "status", "--json");
  assert.equal(status.code, 0, status.err);
  assert.deepEqual(JSON.parse(status.out), {
    version: VERSION,
    places: [
      { program: "claude", place: claude, held: "copy", version: VERSION, target: null, stale: false },
      { program: "codex", place: codex, held: "copy", version: VERSION, target: null, stale: false },
    ],
  });
  assert.equal((await w.sous("skill", "status")).out, `Claude Code: ${claude}, from sous ${VERSION}\nCodex: ${codex}, from sous ${VERSION}\n`);

  const after = await w.sous("doctor", "--json");
  assert.equal(after.code, 0, after.err);
  assert.deepEqual(JSON.parse(after.out) as Doctor, { ok: true, checks: ["git", "Node.js", "Claude Code", "Codex", "Home", "Server", "Skill"].map((name) => ({ name, state: "ok", text: "ok" })) });
  assert.deepEqual(Object.values(await w.sous("doctor")), [0, "git: ok\nNode.js: ok\nClaude Code: ok\nCodex: ok\nHome: ok\nServer: ok\nSkill: ok\n", ""]);

  const removed = await w.sous("skill", "uninstall");
  assert.deepEqual(Object.values(removed), [0, `The sous skill is removed from ${claude} and ${codex}.\n`, ""]);
  assert.ok(!existsSync(claude) && !existsSync(codex));
  assert.equal((await w.sous("skill", "uninstall")).out, "No sous skill is installed.\n");

  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, "SKILL.md"), "Mine.\n");
  const blocked = await w.sous("skill", "install");
  assert.deepEqual(Object.values(blocked), [1, "", `sous: ${claude} holds something sous did not put there. Move it aside, then run sous skill install again.\n`]);
  assert.equal(readFileSync(join(claude, "SKILL.md"), "utf8"), "Mine.\n");
  assert.ok(!existsSync(codex), "a blocked install writes nothing");
});

/** Puts a link at `place` to `target`, after removing what was there, and makes the place's folder. rmSync leaves a broken link there. */
function relink(place: string, target: string): void {
  const held = lstatSync(place, { throwIfNoEntry: false });
  if (held?.isSymbolicLink()) unlinkSync(place);
  else if (held) rmSync(place, { recursive: true });
  mkdirSync(dirname(place), { recursive: true });
  symlinkSync(target, place);
}

test("skill install, status and uninstall treat a link to a link to a cli package's skill folder as a link, and touch only the first link", async (t) => {
  const w = await world(t);
  // The places of the machine the problem was found on: Claude Code's place in CLAUDE_CONFIG_DIR
  // links to ~/.claude/skills/sous, which links to a checkout's skill folder.
  const env = { CLAUDE_CONFIG_DIR: join(w.user, "profile") };
  const sous = (...args: string[]) => w.sousWith({ env }, ...args);
  const place = join(w.user, "profile", "skills", "sous");
  const second = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  const folder = join(w.dir, "checkout", "packages", "cli", "skill", "sous");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), "The skill in a checkout.\n");
  relink(second, folder);
  const chain = () => relink(place, relative(dirname(place), second));
  chain();
  const end = realpathSync(folder);
  const untouched = () => {
    assert.equal(readlinkSync(second), folder, "the second link of the chain still points at the checkout");
    assert.deepEqual(readdirSync(folder), ["SKILL.md"], "the folder at the end of the chain gains no file");
    assert.equal(readFileSync(join(folder, "SKILL.md"), "utf8"), "The skill in a checkout.\n", "the folder at the end of the chain is unchanged");
  };

  const installed = await sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous ${VERSION} is installed:\n  Claude Code: ${place}, in place of a link to ${end}\n  Codex: ${codex}\nA session that starts from now on loads it.\n`, ""]);
  assert.ok(lstatSync(place).isDirectory(), "the place holds a copy, and no link");
  assert.equal(readFileSync(join(place, "SKILL.md"), "utf8"), readFileSync(new URL("../skill/sous/SKILL.md", import.meta.url), "utf8"), "the place holds the skill of this sous");
  assert.deepEqual(JSON.parse(readFileSync(join(place, ".sous.json"), "utf8")), { version: VERSION });
  untouched();

  chain();
  assert.deepEqual(Object.values(await sous("skill", "status")), [0, `Claude Code: ${place}, a link to ${end}\nCodex: ${codex}, from sous ${VERSION}\n`, ""]);
  const status = await sous("skill", "status", "--json");
  assert.equal(status.code, 0, status.err);
  assert.deepEqual(JSON.parse(status.out), {
    version: VERSION,
    places: [
      { program: "claude", place, held: "link", version: null, target: end, stale: false },
      { program: "codex", place: codex, held: "copy", version: VERSION, target: null, stale: false },
    ],
  });
  const json = await sous("skill", "install", "--json");
  assert.equal(json.code, 0, json.err);
  assert.deepEqual(JSON.parse(json.out), {
    version: VERSION,
    places: [
      { program: "claude", place, replaced: "link", target: end },
      { program: "codex", place: codex, replaced: "copy" },
    ],
  });
  untouched();

  chain();
  assert.deepEqual(Object.values(await sous("skill", "uninstall")), [0, `The sous skill is removed from ${place} and ${codex}.\n`, ""]);
  assert.throws(() => lstatSync(place), { code: "ENOENT" }, "uninstall removes the first link");
  untouched();
});

test("skill install refuses a link whose chain ends anywhere but a cli package's skill folder, and nothing changes", async (t) => {
  const w = await world(t);
  const place = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  const mine = join(w.dir, "mine", "skills", "sous");
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, "SKILL.md"), "Mine.\n");
  // A plain second link, and one whose own path ends as a cli package's skill folder does.
  const throughs = [join(w.dir, "links", "sous"), join(w.dir, "fake", "packages", "cli", "skill", "sous")];
  const ends: Array<[string, string]> = [
    [mine, "a folder that is no sous package's skill"],
    [join(w.dir, "gone", "skills", "sous"), "a target that is gone and no sous package's skill folder"],
  ];
  const refusal = `sous: ${place} holds something sous did not put there. Move it aside, then run sous skill install again.\n`;

  for (const through of throughs)
    for (const [end, what] of ends) {
      const chain = `${place} to ${through} to ${what}`;
      relink(through, end);
      relink(place, through);
      assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, `Claude Code: ${place} holds something sous did not put there\nCodex: none, it would be ${codex}\n`, ""], chain);
      assert.deepEqual(Object.values(await w.sous("skill", "install")), [1, "", refusal], chain);
      assert.deepEqual(Object.values(await w.sous("skill", "uninstall")), [0, `No sous skill is installed.\n${place} holds something sous did not put there, and stays.\n`, ""], chain);
      assert.equal(readlinkSync(place), through, chain);
      assert.equal(readlinkSync(through), end, chain);
      assert.ok(!existsSync(codex), `a blocked install writes nothing: ${chain}`);
    }
  assert.equal(readFileSync(join(mine, "SKILL.md"), "utf8"), "Mine.\n");
});

test("a chain of links whose last target is a cli package's skill folder that is gone reads as a stale link, and install replaces only its first link", async (t) => {
  const w = await world(t);
  const place = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  const second = join(w.dir, "links", "sous");
  const gone = join(w.dir, "old", "packages", "cli", "skill", "sous");
  relink(second, gone);
  relink(place, second);

  assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, `Claude Code: ${place}, a link to ${gone}, which is gone. Run sous skill install to update it.\nCodex: none, it would be ${codex}\n`, ""]);
  const status = await w.sous("skill", "status", "--json");
  assert.equal(status.code, 0, status.err);
  assert.deepEqual(JSON.parse(status.out).places[0], { program: "claude", place, held: "link", version: null, target: gone, stale: true });

  const installed = await w.sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous ${VERSION} is installed:\n  Claude Code: ${place}, in place of a link to ${gone}\n  Codex: ${codex}\nA session that starts from now on loads it.\n`, ""]);
  assert.ok(lstatSync(place).isDirectory(), "the place holds a copy, and no link");
  assert.equal(readlinkSync(second), gone, "the second link of the chain is unchanged");
  assert.ok(!existsSync(gone), "install makes no folder at the end of the chain");
});

// Carried from the old engine's skill-command.test.ts, which the switch deleted (36d18418): a direct
// link, live or broken, and the refusal of a link sous did not make.
test("skill install replaces a link to a sous package's skill folder, live or broken, and leaves the folder it pointed at, and uninstall removes such links", async (t) => {
  const w = await world(t);
  const claude = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  const live = join(w.dir, "old-package", "cli", "skill", "sous");
  mkdirSync(live, { recursive: true });
  writeFileSync(join(live, "SKILL.md"), "An older skill.\n");
  const gone = join(w.dir, "removed-checkout", "packages", "cli", "skill", "sous");
  relink(claude, live);
  relink(codex, gone);

  const before = await w.sous("skill", "status", "--json");
  assert.equal(before.code, 0, before.err);
  assert.deepEqual((JSON.parse(before.out) as { places: Array<{ held: string; target: string | null; stale: boolean }> }).places.map((one) => [one.held, one.target, one.stale]), [["link", live, false], ["link", gone, true]]);

  const installed = await w.sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous ${VERSION} is installed:\n  Claude Code: ${claude}, in place of a link to ${live}\n  Codex: ${codex}, in place of a link to ${gone}\nA session that starts from now on loads it.\n`, ""]);
  for (const place of [claude, codex]) {
    assert.ok(lstatSync(place).isDirectory(), `${place} is a folder now`);
    assert.equal(readFileSync(join(place, "SKILL.md"), "utf8"), readFileSync(new URL("../skill/sous/SKILL.md", import.meta.url), "utf8"));
  }
  assert.equal(readFileSync(join(live, "SKILL.md"), "utf8"), "An older skill.\n", "the linked folder keeps its file");

  relink(claude, live);
  relink(codex, gone);
  const unlinked = await w.sous("skill", "uninstall", "--json");
  assert.equal(unlinked.code, 0, unlinked.err);
  assert.deepEqual(JSON.parse(unlinked.out), { removed: [claude, codex], kept: [] });
  for (const place of [claude, codex]) assert.throws(() => lstatSync(place), { code: "ENOENT" }, `the link at ${place} is gone, broken or not`);
  assert.equal(readFileSync(join(live, "SKILL.md"), "utf8"), "An older skill.\n", "the folder it pointed at stays");
});

test("skill install refuses, and writes nothing, when a place holds a folder or a link that sous did not make", async (t) => {
  const w = await world(t);
  const claude = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, "SKILL.md"), "My own skill named sous.\n");

  assert.deepEqual(Object.values(await w.sous("skill", "install")), [1, "", `sous: ${claude} holds something sous did not put there. Move it aside, then run sous skill install again.\n`]);
  assert.equal(readFileSync(join(claude, "SKILL.md"), "utf8"), "My own skill named sous.\n");
  assert.ok(!existsSync(codex), "the other place was not written either");

  const elsewhere = join(w.dir, "another-skill");
  mkdirSync(elsewhere);
  relink(codex, elsewhere);
  assert.deepEqual(Object.values(await w.sous("skill", "install")), [1, "", `sous: ${claude} and ${codex} hold something sous did not put there. Move it aside, then run sous skill install again.\n`]);
  assert.ok(lstatSync(codex).isSymbolicLink(), "the link stays");
  const status = await w.sous("skill", "status", "--json");
  assert.equal(status.code, 0, status.err);
  assert.deepEqual((JSON.parse(status.out) as { places: Array<{ held: string }> }).places.map((one) => one.held), ["other", "other"]);

  assert.deepEqual(Object.values(await w.sous("skill", "uninstall")), [0, `No sous skill is installed.\n${claude} and ${codex} hold something sous did not put there, and stay.\n`, ""]);
  assert.ok(existsSync(join(claude, "SKILL.md")) && lstatSync(codex).isSymbolicLink(), "uninstall leaves both");
});

test("a link whose path runs through a file reads as a stale link when it names a cli package's skill folder, and sous skill does not fail", async (t) => {
  const w = await world(t);
  const place = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  mkdirSync(join(w.dir, "loop"));
  writeFileSync(join(w.dir, "loop", "file"), "A file, and no folder.\n");
  const target = join(w.dir, "loop", "file", "cli", "skill", "sous");
  relink(place, target);

  const said = `Claude Code: ${place}, a link to ${target}, which is gone. Run sous skill install to update it.\nCodex: none, it would be ${codex}\n`;
  assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, said, ""]);
  const status = await w.sous("skill", "status", "--json");
  assert.equal(status.code, 0, status.err);
  assert.deepEqual(JSON.parse(status.out).places[0], { program: "claude", place, held: "link", version: null, target, stale: true });
  assert.deepEqual(Object.values(await w.sous("skill", "uninstall")), [0, `The sous skill is removed from ${place}.\n`, ""]);
  assert.throws(() => lstatSync(place), { code: "ENOENT" });
  relink(place, target);
  const installed = await w.sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous ${VERSION} is installed:\n  Claude Code: ${place}, in place of a link to ${target}\n  Codex: ${codex}\nA session that starts from now on loads it.\n`, ""]);
  assert.equal(readFileSync(join(w.dir, "loop", "file"), "utf8"), "A file, and no folder.\n");
});

// Root reads a folder whatever its mode, so this test skips when it runs as root.
test("a chain through a folder sous cannot read ends at the last link it can read, so the place is not sous's, and sous skill does not fail (skipped as root)", { skip: process.getuid?.() === 0 }, async (t) => {
  const w = await world(t);
  const place = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  const folder = join(w.dir, "pkg", "cli", "skill", "sous");
  mkdirSync(folder, { recursive: true });
  const locked = join(w.dir, "locked");
  const inner = join(locked, "inner", "link");
  relink(inner, folder);
  relink(place, inner);
  chmodSync(locked, 0o000);
  try {
    assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, `Claude Code: ${place} holds something sous did not put there\nCodex: none, it would be ${codex}\n`, ""]);
    assert.deepEqual(Object.values(await w.sous("skill", "install")), [1, "", `sous: ${place} holds something sous did not put there. Move it aside, then run sous skill install again.\n`]);
    assert.deepEqual(Object.values(await w.sous("skill", "uninstall")), [0, `No sous skill is installed.\n${place} holds something sous did not put there, and stays.\n`, ""]);
    assert.equal(readlinkSync(place), inner, "the link stays");
    assert.ok(!existsSync(codex), "a blocked install writes nothing");
  } finally {
    chmodSync(locked, 0o755);
  }
});

test("a broken chain follows a relative target from the folder its link is really in, as the file system does", async (t) => {
  const w = await world(t);
  const place = join(w.user, ".claude", "skills", "sous");
  const codex = join(w.user, ".agents", "skills", "sous");
  // view/links is a link to real/cli/links, so ../skill/sous from a link in it is real/cli/skill/sous.
  mkdirSync(join(w.dir, "real", "cli", "links"), { recursive: true });
  relink(join(w.dir, "view", "links"), join(w.dir, "real", "cli", "links"));
  relink(join(w.dir, "view", "links", "sous"), join("..", "skill", "sous"));
  relink(place, join(w.dir, "view", "links", "sous"));
  const gone = join(w.dir, "real", "cli", "skill", "sous");

  assert.deepEqual(Object.values(await w.sous("skill", "status")), [0, `Claude Code: ${place}, a link to ${gone}, which is gone. Run sous skill install to update it.\nCodex: none, it would be ${codex}\n`, ""]);
});

test("catalog lists the programs, the workflows and the agents, in text and in JSON", async (t) => {
  const w = await world(t);
  w.write(".sous/workflows/good.yaml", GOOD);
  w.write(".sous/agents/builder.md", AGENT);
  const json = await w.sous("catalog", "--json");
  assert.equal(json.code, 0, json.err);
  const catalog = JSON.parse(json.out) as Catalog;
  assert.deepEqual(catalog.workflows.map((one) => one.name), ["good"]);
  assert.ok(catalog.agents.some((one) => one.name === "builder"));
  assert.deepEqual(catalog.harnesses.map((one) => [one.name, one.ready]), [["claude", true], ["codex", true]]);

  const text = await w.sous("catalog");
  assert.equal(text.code, 0, text.err);
  const lines = text.out.split("\n");
  for (const line of ["Programs:", "Workflows:", "Agents:"]) assert.ok(lines.includes(line), `${line}\n${text.out}`);
  assert.ok(lines.some((line) => /^ {2}good\b.*--ticket <value>/.test(line)), text.out);
  assert.ok(lines.some((line) => /^ {2}builder\b.*Builds\./.test(line)), text.out);
});

test("a relative SOUS_HOME is made absolute, so the server and its runs use the same home", async (t) => {
  const w = await world(t);
  const relative = await w.sousWith({ cwd: w.dir, env: { SOUS_HOME: "home" } }, "status");
  assert.deepEqual([relative.code, relative.out], [0, "No runs yet. Start one with sous run.\n"], relative.err);
  const { url } = w.server()!;
  const health = await w.client().health();
  assert.equal(health.home, homePaths(w.home).home);
  const stopped = await w.sousWith({ cwd: w.dir, env: { SOUS_HOME: "home" } }, "serve", "--stop");
  assert.deepEqual([stopped.code, stopped.out], [0, `The sous server at ${url} is stopped. Its runs go on.\n`], stopped.err);
});
