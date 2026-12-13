// sous check, init, doctor, catalog and skill (design 10.1 and 11): check prints the problems,
// then the warnings, and exits 1 on a problem. init writes a working workflow into an empty git
// project, which check then passes. doctor fails until the skill is installed, and skill installs,
// shows and removes the sous skill in the places of Claude Code and Codex in the command's HOME,
// in place of the copy sous 0.2.0 installed there (decision 106).

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Catalog, Doctor } from "@sous-run/sdk";
import { homePaths } from "@sous-run/engine";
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

  // The copy sous 0.2.0 installed for Claude Code, with its mark, which install replaces (decision 106).
  mkdirSync(claude, { recursive: true });
  writeFileSync(join(claude, "SKILL.md"), "---\nname: sous\n---\nThe skill of sous 0.2.0, with --team.\n");
  writeFileSync(join(claude, ".sous.json"), `${JSON.stringify({ version: "0.2.0" })}\n`);
  const installed = await w.sous("skill", "install");
  assert.deepEqual(Object.values(installed), [0, `The sous skill of sous 0.2.0 is installed:\n  Claude Code: ${claude}\n  Codex: ${codex}\nA session that starts from now on loads it.\n`, ""]);
  for (const place of [claude, codex]) {
    assert.match(readFileSync(join(place, "SKILL.md"), "utf8"), /^---\nname: sous\n/);
    assert.ok(!readFileSync(join(place, "SKILL.md"), "utf8").includes("--team"), `${place} holds the skill of this sous`);
    assert.deepEqual(JSON.parse(readFileSync(join(place, ".sous.json"), "utf8")), { version: "0.2.0" });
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
    version: "0.2.0",
    places: [
      { program: "claude", place: claude, held: "copy", version: "0.2.0", target: null, stale: false },
      { program: "codex", place: codex, held: "copy", version: "0.2.0", target: null, stale: false },
    ],
  });
  assert.equal((await w.sous("skill", "status")).out, `Claude Code: ${claude}, from sous 0.2.0\nCodex: ${codex}, from sous 0.2.0\n`);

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
