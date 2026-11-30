// The parts the capstones' tests share, in test/helpers/capstones.ts, each on the stand-ins or on
// files the test writes: a project from the calculator fixture with a capstone's workflow and home
// config, tmux on a socket of its own with a program's first-run question answered, the check of
// your own logins that a live test makes before it runs, and the reader of a program's own session
// file that tells how many times each prompt reached it.

import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext, test } from "node:test";
import { readState } from "@sous-run/engine/testing";
import { CALC_FILE } from "./helpers/calculator.js";
import { capstoneProject, dropOuterSession, liveSkip, missingLogins, openProgram, processesUnder, sentTimes, sessionPrompts, TMUX_PATH, tmuxSession, until } from "./helpers/capstones.js";
import { fakeWorld } from "./helpers/fake-world.js";

/** A folder of its own in the temporary folder, removed when the test ends. */
function tempDir(t: TestContext, prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const meta = (name: string) => `export const meta = { name: '${name}', description: 'A capstone part', place: 'folder' }`;

describe("a capstone's project", () => {
  test("holds the committed calculator fixture and the capstone's workflow, and its home has the capstone's config", async (t) => {
    const world = fakeWorld(t);
    capstoneProject(world.projectDir, world.paths, { name: "pages", workflow: `${meta("pages")}\nreturn 'made'`, config: { maxAgents: 6 } });

    assert.ok(world.git("ls-files").split("\n").includes(CALC_FILE), "the fixture is committed");
    assert.equal(world.git("status", "--porcelain"), "", "nothing is left uncommitted");
    const config = JSON.parse(readFileSync(world.paths.config, "utf8")) as Record<string, unknown>;
    assert.equal(config.maxAgents, 6);
    assert.equal(config.notify, false, "the home keeps the config it had");
    const ran = await world.sous("run", "pages", "--wait", "--json");
    assert.equal(ran.code, 0, `${ran.stdout}\n${ran.stderr}`);
    assert.equal((JSON.parse(ran.stdout) as { result?: unknown }).result, "made");
  });
});

describe("tmux on a socket of its own", { skip: !TMUX_PATH && "tmux is not installed" }, () => {
  test("opens a program in a pane, answers its trust question, types into its composer, and lists what runs under the pane", { timeout: 120_000 }, async (t) => {
    const dir = tempDir(t, "sous-capstone-tmux-");
    // A program that asks, as Claude Code does on a new folder, whether to trust it, then shows a
    // composer and echoes the line typed into it.
    const program = join(dir, "program.sh");
    writeFileSync(
      program,
      [
        "printf 'Do you trust the files in this folder?\\n\\342\\235\\257 1. Yes, I trust this folder\\n  2. No, exit\\n'",
        "read answer",
        "clear",
        "printf '\\342\\235\\257 \\n? for shortcuts\\n'",
        "read line",
        'echo "got: $line"',
        "sleep 600",
        "",
      ].join("\n"),
    );
    chmodSync(program, 0o755);
    const person = tmuxSession(`sous-capstone-parts-${process.pid}`);
    t.after(() => void person.kill());
    person.start(dir, `sh ${program}`, { LANG: "en_US.UTF-8" });

    await openProgram(t, person, "claude");
    await person.type("hello");
    await until(() => person.history().includes("got: hello"), 30_000, () => `the program never got the line. The screen:\n${person.history()}`);
    assert.ok(
      processesUnder(person.pid()).some((one) => /\bsleep 600\b/.test(one.command)),
      "the program's sleep runs under the pane",
    );
  });
});

describe("the logins check", () => {
  const folders = (t: TestContext) => {
    const dir = tempDir(t, "sous-capstone-logins-");
    const claude = join(dir, "claude");
    const codex = join(dir, "codex");
    mkdirSync(claude);
    mkdirSync(codex);
    return { claude, codex };
  };

  test("finds no login in empty folders, and each login once its file holds one", (t) => {
    const { claude, codex } = folders(t);
    const env = { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
    assert.deepEqual(
      missingLogins(["claude", "codex"], env).map((line) => line.split(":")[0]),
      ["Claude Code", "Codex"],
    );
    writeFileSync(join(claude, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "someone@example.com" } }));
    assert.deepEqual(missingLogins(["claude", "codex"], env).map((line) => line.split(":")[0]), ["Codex"]);
    writeFileSync(join(codex, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { access_token: "x" } }));
    assert.deepEqual(missingLogins(["claude", "codex"], env), []);
  });

  test("takes a Claude Code token or an Anthropic API key in the environment as a login", (t) => {
    const { claude } = folders(t);
    assert.deepEqual(missingLogins(["claude"], { CLAUDE_CONFIG_DIR: claude, CLAUDE_CODE_OAUTH_TOKEN: "token" }), []);
    assert.deepEqual(missingLogins(["claude"], { CLAUDE_CONFIG_DIR: claude, ANTHROPIC_API_KEY: "key" }), []);
  });

  test("skips a live test unless SOUS_LIVE_PROTOCOL is 1, and stops one whose logins are missing", (t) => {
    const { claude, codex } = folders(t);
    const env = { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
    assert.match(String(liveSkip(["claude"], env)), /SOUS_LIVE_PROTOCOL=1/);
    assert.throws(() => liveSkip(["claude"], { ...env, SOUS_LIVE_PROTOCOL: "1" }), /Claude Code/);
    writeFileSync(join(claude, ".claude.json"), JSON.stringify({ oauthAccount: {} }));
    assert.equal(liveSkip(["claude"], { ...env, SOUS_LIVE_PROTOCOL: "1" }), false);
  });
});

describe("a live test's environment", () => {
  test("loses the variables that would put its programs inside the session that runs it, and keeps the logins", () => {
    const env: NodeJS.ProcessEnv = { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CODEX_THREAD_ID: "t", SOUS_HOME: "/h", PARADEV_ROOM: "r", CLAUDE_CONFIG_DIR: "/c", CODEX_HOME: "/x", PATH: "/bin" };
    dropOuterSession(env);
    assert.deepEqual(env, { CLAUDE_CONFIG_DIR: "/c", CODEX_HOME: "/x", PATH: "/bin" });
  });
});

describe("a program's own session file", () => {
  for (const [program, model] of [
    ["claude", "claude/haiku"],
    ["codex", "codex/gpt-fake"],
  ] as const) {
    test(`on the ${program} stand-in, gives each prompt the session got, and how many times`, async (t) => {
      const world = fakeWorld(t);
      world.workflow(
        "twice",
        `${meta("twice")}\nconst impl = session({ label: 'impl', model: '${model}' })\nawait impl.send('Remember the word FIG.')\nreturn await impl.send('Say the word.')`,
      );
      const ran = await world.sous("run", "twice", "--wait", "--json");
      assert.equal(ran.code, 0, `${ran.stdout}\n${ran.stderr}`);
      const state = readState(world.paths, (JSON.parse(ran.stdout) as { runId: string }).runId);
      const sessionId = state?.journal?.find((row) => row.call?.label === "impl")?.session?.sessionId;
      assert.ok(sessionId, "the session has an id");

      const sent = sessionPrompts(program, sessionId, { fakes: world.dir });
      assert.deepEqual(sentTimes(sent, ["Remember the word FIG.", "Say the word.", "Never sent."]), { "Remember the word FIG.": 1, "Say the word.": 1, "Never sent.": 0 });
    });
  }

  test("reads Claude Code's session file and Codex's rollout under their config folders", (t) => {
    const dir = tempDir(t, "sous-capstone-sessions-");
    for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]) {
      const before = process.env[name];
      t.after(() => {
        if (before === undefined) delete process.env[name];
        else process.env[name] = before;
      });
    }
    process.env.CLAUDE_CONFIG_DIR = join(dir, "claude");
    process.env.CODEX_HOME = join(dir, "codex");
    mkdirSync(join(dir, "claude", "projects", "-some-folder"), { recursive: true });
    mkdirSync(join(dir, "codex", "sessions", "2026", "11", "30"), { recursive: true });
    const user = (text: string) => JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } });
    writeFileSync(join(dir, "claude", "projects", "-some-folder", "c-1.jsonl"), [user("Fix add."), user("Fix add."), user("Continue the task.")].join("\n") + "\n");
    const item = (text: string) => JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
    writeFileSync(join(dir, "codex", "sessions", "2026", "11", "30", "rollout-2026-11-30T10-00-00-x-1.jsonl"), [item("<environment_context>here</environment_context>"), item("Fix add.")].join("\n") + "\n");

    assert.deepEqual(sentTimes(sessionPrompts("claude", "c-1"), ["Fix add.", "Continue the task."]), { "Fix add.": 2, "Continue the task.": 1 });
    assert.deepEqual(sessionPrompts("codex", "x-1"), ["Fix add."]);
  });
});
