// The calculator fixture that the engine protocol's scenarios and capstones run on. A fresh copy
// is a git repository of one commit whose `npm test` fails five tests, one per function, and each
// function's one-line fix makes its own test pass and no other. Each of the four skills is there
// for Claude Code and for Codex, runs only when typed as a command, and holds a code word that no
// other file of the fixture holds. sous's own skill list finds each skill for both programs.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { homePaths, listSkills } from "@sous-run/engine";
import { applyFix, CALC_FILE, CODE_WORDS, copyCalculator, FIXES, FUNCTIONS, SKILL_FILES, type CalcFunction, type FixtureSkill } from "./helpers/calculator.js";

const SKILLS = Object.keys(CODE_WORDS) as FixtureSkill[];

/** Run a command in `cwd` and give its exit code and output. NODE_TEST_CONTEXT would make the
 *  fixture's `node --test` report to this test's runner, and npm's own settings from the caller's
 *  package manager would change how npm runs, so both stay out. */
function run(cwd: string, command: string, ...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = { npm_config_update_notifier: "false" };
  for (const [name, value] of Object.entries(process.env)) if (name !== "NODE_TEST_CONTEXT" && !name.toLowerCase().startsWith("npm_")) env[name] = value;
  return new Promise((done) => {
    execFile(command, args, { cwd, env, encoding: "utf8" }, (error, stdout, stderr) => {
      done({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

/** The fixture's tests in a copy, with the TAP reporter, read as the counts and each top-level
 *  test's result by the function its name starts with. They run through `npm test`, or, with
 *  `direct`, through the script's own `node --test`, which skips npm's start-up. */
async function npmTest(cwd: string, direct = false) {
  const command = direct ? [process.execPath, "--test"] : ["npm", "test", "--"];
  const { code, stdout, stderr } = await run(cwd, command[0]!, ...command.slice(1), "--test-reporter=tap");
  const count = (word: string) => Number(new RegExp(`^# ${word} (\\d+)$`, "m").exec(stdout)?.[1]);
  const results = new Map<string, boolean>();
  for (const match of stdout.matchAll(/^(not )?ok \d+ - (\S+)/gm)) results.set(match[2]!, !match[1]);
  return { code, tests: count("tests"), pass: count("pass"), fail: count("fail"), results, output: `${stdout}\n${stderr}` };
}

/** Every file of a folder past .git, by its path from the folder. */
const filesOf = (dir: string) =>
  (readdirSync(dir, { recursive: true, withFileTypes: true }) as Array<{ name: string; parentPath: string; isFile(): boolean }>)
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .filter((path) => !path.startsWith(".git/"))
    .sort();

/** A skill file's front matter, as its lines. */
const frontMatter = (text: string) => /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1]?.split("\n") ?? [];

describe("the calculator fixture", () => {
  it("copies into a git repository of one commit with a clean work tree", async () => {
    const dir = copyCalculator();
    const git = async (...args: string[]) => (await run(dir, "git", ...args)).stdout;
    assert.equal((await git("rev-list", "--count", "HEAD")).trim(), "1");
    assert.equal(await git("status", "--porcelain"), "");
    assert.equal((await git("branch", "--show-current")).trim(), "main");
  });

  it("needs no install, and its npm test fails exactly five tests, one per function", async () => {
    const dir = copyCalculator();
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    assert.deepEqual(pkg.scripts, { test: "node --test" });
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);

    const result = await npmTest(dir);
    assert.notEqual(result.code, 0, result.output);
    assert.equal(result.tests, 5, result.output);
    assert.equal(result.fail, 5, result.output);
    assert.equal(result.pass, 0, result.output);
    assert.deepEqual([...result.results.keys()].sort(), [...FUNCTIONS].sort(), result.output);
  });

  it("each function's one-line fix makes its own test pass and leaves the other four failing", async () => {
    await Promise.all(
      FUNCTIONS.map(async (name: CalcFunction) => {
        const dir = copyCalculator(`calculator-${name}`);
        applyFix(dir, name);
        const diff = await run(dir, "git", "diff", "--numstat");
        assert.equal(diff.stdout.trim(), `1\t1\t${CALC_FILE}`, `the fix of ${name} is not one line`);
        assert.equal(readFileSync(join(dir, CALC_FILE), "utf8").includes(FIXES[name].fix), true);

        const result = await npmTest(dir, true);
        assert.notEqual(result.code, 0, result.output);
        assert.equal(result.pass, 1, `${name}: ${result.output}`);
        assert.equal(result.fail, 4, `${name}: ${result.output}`);
        assert.equal(result.results.get(name), true, `${name}: ${result.output}`);
        for (const other of FUNCTIONS) if (other !== name) assert.equal(result.results.get(other), false, `${name}: ${other} passed`);
      }),
    );
  });

  it("all five fixes together make npm test pass", async () => {
    const dir = copyCalculator();
    for (const name of FUNCTIONS) applyFix(dir, name);
    const result = await npmTest(dir);
    assert.equal(result.code, 0, result.output);
    assert.equal(result.pass, 5, result.output);
  });

  it("has each skill for Claude Code and for Codex, run only when typed as a command", () => {
    const dir = copyCalculator();
    for (const name of SKILLS) {
      for (const [program, path] of Object.entries(SKILL_FILES(name))) {
        const lines = frontMatter(readFileSync(join(dir, path), "utf8"));
        assert.ok(lines.includes(`name: ${name}`), `${program} ${path} has no name: ${name}`);
        assert.ok(lines.some((line) => /^description: \S/.test(line)), `${program} ${path} has no description`);
        assert.ok(lines.includes("disable-model-invocation: true"), `${program} ${path} can run without the command`);
      }
      // Codex reads only the name and the description of SKILL.md. Its own setting for a skill
      // that runs only when named is in agents/openai.yaml beside it.
      const policy = readFileSync(join(dir, ".agents", "skills", name, "agents", "openai.yaml"), "utf8");
      assert.match(policy, /^policy:\n {2}allow_implicit_invocation: false$/m, `${name} can run on Codex without the command`);
    }
  });

  it("says in its page skills what capstone 2 checks: one hex form, and one restyle for every page", () => {
    const dir = copyCalculator();
    const hex = /six-digit hex code in lower case, `#rrggbb`/;
    for (const [program, path] of Object.entries(SKILL_FILES("make-page"))) {
      const text = readFileSync(join(dir, path), "utf8");
      assert.match(text, hex, `${program} make-page`);
      // Pages made with no name each get a file name of their own.
      assert.match(text, /`pages\/page-1\.html`, `pages\/page-2\.html`/, `${program} make-page`);
      assert.doesNotMatch(text, /use the name page\b/, `${program} make-page`);
    }
    for (const [program, path] of Object.entries(SKILL_FILES("restyle"))) {
      const text = readFileSync(join(dir, path), "utf8");
      assert.match(text, hex, `${program} restyle`);
      assert.match(text, /every page in the folder `pages`/, `${program} restyle`);
      assert.doesNotMatch(text, /your own page/, `${program} restyle`);
      // The color comes as the argument, else from the room.
      assert.match(text, program === "claude" ? /\$ARGUMENTS/ : /`\$restyle`/, `${program} restyle`);
      assert.match(text, /the color the room agreed on/, `${program} restyle`);
    }
  });

  it("is a project whose skills sous finds for both programs", () => {
    const dir = copyCalculator();
    const home = mkdtempSync(join(tmpdir(), "sous-calculator-home-"));
    const rows = listSkills(homePaths(home), dir, { HOME: home, CLAUDE_CONFIG_DIR: join(home, ".claude"), CODEX_HOME: join(home, ".codex") });
    assert.deepEqual(rows.map((row) => row.name).sort(), [...SKILLS].sort());
    for (const row of rows) assert.deepEqual([...row.harnesses].sort(), ["claude", "codex"], row.name);
  });

  it("holds each code word in its own skill's two files and nowhere else", () => {
    const dir = copyCalculator();
    const files = filesOf(dir).map((path) => ({ path, text: readFileSync(join(dir, path), "utf8") }));
    for (const [name, word] of Object.entries(CODE_WORDS) as Array<[FixtureSkill, string]>) {
      assert.match(word, /^[A-Z]+-\d{2}$/, `the code word of ${name} is not in the canary's form`);
      const holders = files.filter((file) => file.text.includes(word)).map((file) => file.path);
      assert.deepEqual(holders, Object.values(SKILL_FILES(name)).sort(), word);
    }
  });
});
