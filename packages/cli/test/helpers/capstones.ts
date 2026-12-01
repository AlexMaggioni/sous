// What the capstones' tests share, live and on the stand-ins:
//
// - a capstone's project: the calculator fixture, committed, the capstone's workflow and the lines
//   it adds to the home's config;
// - a live test's environment and the check of your own logins it makes before it runs;
// - tmux on a socket of its own, for a person who joins a step, and the program's first-run
//   questions answered on its screen;
// - the prompts a program kept in its own session file, and how many times each reached it, for
//   "no finished turn ran twice".
//
// The live tests of the engine protocol, children.test.ts and protocol-join.test.ts, take their
// tmux and environment parts from here too. Nothing here reads or writes the real home folder
// unless a live test runs on it, with your own logins.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { TestContext } from "node:test";
import type { HomePaths } from "@sous-run/engine";
import { addCalculator } from "./calculator.js";
import { programPrompts } from "./live-run.js";

export type Program = "claude" | "codex";

/** A capstone's own parts: its workflow's name and text, and the lines its home's config adds. */
export interface Capstone {
  name: string;
  workflow: string;
  config?: Record<string, unknown>;
}

/**
 * Makes a capstone's project of a world's project and home, live or on the stand-ins: copies the
 * calculator fixture into the project and commits it, writes the workflow to
 * .sous/workflows/<name>.js, and adds `config` to the home's config.json over what it holds.
 */
export function capstoneProject(project: string, paths: HomePaths, capstone: Capstone): void {
  addCalculator(project);
  const workflows = join(project, ".sous", "workflows");
  mkdirSync(workflows, { recursive: true });
  writeFileSync(join(workflows, `${capstone.name}.js`), capstone.workflow);
  const config = existsSync(paths.config) ? (JSON.parse(readFileSync(paths.config, "utf8")) as Record<string, unknown>) : {};
  writeFileSync(paths.config, JSON.stringify({ ...config, ...capstone.config }));
}

/**
 * Removes from `env` the variables that would make a program the test starts, or a step's, think
 * it runs inside the session that runs the test, or inside a terminal app's wrapper.
 * CLAUDE_CONFIG_DIR and CODEX_HOME stay, since they hold the logins.
 */
export function dropOuterSession(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of Object.keys(env)) {
    if (["CLAUDECODE", "CLAUDE_PID", "AI_AGENT", "NODE_TEST_CONTEXT", "SOUS_HOME", "SOUS_RUN_ID", "SOUS_SESSION_TOKEN", "CODEX_THREAD_ID"].includes(name) || /^(CLAUDE_CODE_|SUPERSET_|PARADEV_)/.test(name)) delete env[name];
  }
}

function jsonFile(file: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * The programs whose login is missing, one line each, read from files and the environment with no
 * program started. Claude Code is logged in when CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_API_KEY is
 * set, when .claude.json (in CLAUDE_CONFIG_DIR, or the home folder) holds an `oauthAccount`, or
 * when .credentials.json in its config folder holds `claudeAiOauth`. Codex is logged in when
 * auth.json in CODEX_HOME, or ~/.codex, holds `tokens` or an `OPENAI_API_KEY`.
 */
export function missingLogins(programs: Program[], env: NodeJS.ProcessEnv = process.env): string[] {
  const home = env.HOME ?? homedir();
  return programs.flatMap((program) => {
    if (program === "claude") {
      if (env.CLAUDE_CODE_OAUTH_TOKEN || env.ANTHROPIC_API_KEY) return [];
      const folder = env.CLAUDE_CONFIG_DIR ?? join(home, ".claude");
      const state = join(env.CLAUDE_CONFIG_DIR ?? home, ".claude.json");
      const credentials = join(folder, ".credentials.json");
      if (jsonFile(state)?.oauthAccount || jsonFile(credentials)?.claudeAiOauth) return [];
      return [`Claude Code: no login in ${state} or ${credentials}, and neither CLAUDE_CODE_OAUTH_TOKEN nor ANTHROPIC_API_KEY is set`];
    }
    const auth = join(env.CODEX_HOME ?? join(home, ".codex"), "auth.json");
    const login = jsonFile(auth);
    if (login?.tokens || login?.OPENAI_API_KEY) return [];
    return [`Codex: no login in ${auth}`];
  });
}

/**
 * A live test's skip: the reason to skip unless SOUS_LIVE_PROTOCOL is 1, else false. When it is 1
 * and a program's login is missing, it throws, naming each missing login, so the test file fails
 * before any run starts.
 */
export function liveSkip(programs: Program[], env: NodeJS.ProcessEnv = process.env): string | false {
  if (env.SOUS_LIVE_PROTOCOL !== "1") return "set SOUS_LIVE_PROTOCOL=1 to run it, on your own logins";
  const missing = missingLogins(programs, env);
  if (missing.length) throw new Error(`a live test needs your logins:\n${missing.join("\n")}`);
  return false;
}

/** The tmux command: the first on PATH, else Homebrew's, else none. */
export const TMUX_PATH: string | undefined = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, "tmux")), "/opt/homebrew/bin/tmux"].find((file) => existsSync(file));

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Polls `check` every half second until it gives a value, or fails after `ms` with `what()`. */
export async function until<T>(check: () => Promise<T | undefined | false> | T | undefined | false, ms: number, what: () => string): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) assert.fail(what());
    await pause(500);
  }
}

/** A tmux session of a test's own. */
export interface Tmux {
  /** Starts the session's one pane in `cwd`, running `command`, with `env` added. */
  start(cwd: string, command: string, env?: Record<string, string>): void;
  /** The visible screen. */
  screen(): string;
  /** The screen and its scrollback, with wrapped lines joined. */
  history(): string;
  /** The pane's process id. */
  pid(): number;
  /** Types text, then Enter a second later. Codex takes a fast Enter as part of a paste. */
  type(text: string): Promise<void>;
  keys(...keys: string[]): void;
  /** Ends the session, its server and the server's socket file. */
  kill(): void;
}

/** A tmux session on a socket of its own, named `name`, so killing it touches nothing else. */
export function tmuxSession(name: string): Tmux {
  const tmux = TMUX_PATH;
  if (!tmux) throw new Error("tmux is not installed");
  const env = { ...process.env };
  const run = (...args: string[]) => {
    const out = spawnSync(tmux, ["-L", name, ...args], { env, encoding: "utf8" });
    if (out.status !== 0) throw new Error(`tmux ${args[0]} failed: ${out.stderr}`);
    return out.stdout;
  };
  return {
    start: (cwd, command, extra = {}) => void run("new-session", "-d", "-s", name, "-x", "200", "-y", "50", "-c", cwd, ...Object.entries(extra).flatMap(([key, value]) => ["-e", `${key}=${value}`]), command),
    screen: () => run("capture-pane", "-p", "-t", name),
    history: () => run("capture-pane", "-p", "-J", "-S", "-2000", "-t", name),
    pid: () => Number(run("display-message", "-p", "-t", name, "#{pane_pid}").trim()),
    type: async (text) => {
      run("send-keys", "-t", name, "-l", text);
      await pause(1_000);
      run("send-keys", "-t", name, "Enter");
    },
    keys: (...keys) => void run("send-keys", "-t", name, ...keys),
    kill: () => {
      // The server ends with its last session, and leaves its socket file behind.
      const socket = spawnSync(tmux, ["-L", name, "display-message", "-p", "#{socket_path}"], { env, encoding: "utf8" }).stdout.trim();
      spawnSync(tmux, ["-L", name, "kill-session", "-t", name], { env });
      if (socket) rmSync(socket, { force: true });
    },
  };
}

/** Every process under `root`, at any depth, root excluded, with its command line. */
export function processesUnder(root: number): Array<{ pid: number; command: string }> {
  const rows = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,command="], { encoding: "utf8" })
    .stdout.split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]! }] : [];
    });
  const found: Array<{ pid: number; command: string }> = [];
  const walk = (parent: number) => {
    for (const row of rows.filter((each) => each.ppid === parent)) {
      found.push({ pid: row.pid, command: row.command });
      walk(row.pid);
    }
  };
  walk(root);
  return found;
}

/** Whether the program shows that a turn runs. */
const busy = (screen: string) => /esc to interrupt|esc to cancel|Working \(/i.test(screen);

/** Waits `atLeast` ms, then until the program shows no running turn on three looks in a row. */
export async function idle(person: Tmux, atLeast: number, ms: number): Promise<void> {
  await pause(atLeast);
  let quiet = 0;
  await until(() => (busy(person.screen()) ? ((quiet = 0), false) : ++quiet >= 3), ms, () => `the program stayed busy. The screen:\n${person.screen()}`);
}

/**
 * Answers the program's first-run questions, such as whether to trust the run's folder, until the
 * program's composer shows. Codex numbers its choices, and a notice of new hooks can come first,
 * which this passes over without trusting them. Codex 0.169.0 asks "Trust this folder?" with
 * "1. Trust and continue", and can ask it only once the resumed session shows, so a caller that
 * types later checks for it again. Claude Code may put the cursor on "No, exit".
 */
export async function openProgram(t: TestContext, person: Tmux, program: Program): Promise<void> {
  const answered = new Set<string>();
  // A resumed Codex session shows the earlier prompts as "›" lines too, so its composer is the
  // last "›" line, near the bottom of the screen.
  const composer = (screen: string) => {
    const lines = screen.split("\n").filter((line) => line.trim());
    const last = lines.map((line) => /^›\s/.test(line)).lastIndexOf(true);
    return last >= 0 && last >= lines.length - 4;
  };
  const ready = (screen: string) => (program === "claude" ? /^\s*❯\s/m.test(screen) && /\? for shortcuts|bypass|accept edits|plan mode|shift\+tab|─{20}/.test(screen) && !/trust/i.test(screen) : composer(screen) && !/trust|Booting|Starting MCP/i.test(screen));
  await until(
    () => {
      const screen = person.screen();
      if (/SOUS_JOIN_EXIT=/.test(screen)) assert.fail(`sous join ended before the program opened. The screen:\n${person.history()}`);
      if (answered.has(screen)) return false;
      if (/trust|hooks|Continue without/i.test(screen)) {
        // Claude Code lists "No, exit" above "Yes, I trust this folder", with no numbers.
        // Codex's folder question; any other notice, such as new hooks, is passed over untrusted.
        const numbered = /Trust this folder\?/.test(screen) ? /(\d)\.\s*Trust and continue/m.exec(screen) : /(\d)\.\s*(?:Yes|Skip\s*$|Continue without trusting)/m.exec(screen);
        let keys: string[] | undefined;
        if (/❯\s*(?:\d\.\s*)?No\b[^\n]*\n[^\n]*Yes/.test(screen)) keys = ["Down", "Enter"];
        else if (/❯\s*(?:\d\.\s*)?Yes/.test(screen)) keys = ["Enter"];
        else if (numbered) keys = [numbered[1]!, "Enter"];
        if (keys) {
          person.keys(...keys);
          t.diagnostic(`answered a first-run question with ${keys.join(" ")}:\n${screen.trim()}`);
          answered.add(screen);
          return false;
        }
      }
      return ready(screen);
    },
    120_000,
    () => `the program never showed its composer. The screen:\n${person.history()}`,
  );
  await idle(person, 2_000, 60_000);
}

/**
 * The user messages a session's program kept in its own session file, oldest first. With `fakes`,
 * the stand-in's file in that folder: claude-sessions/<id> or codex-threads/<id>, one
 * `{ role, text }` line per message. Without it, the real program's file under CLAUDE_CONFIG_DIR
 * or CODEX_HOME, as programPrompts in live-run.ts reads it.
 */
export function sessionPrompts(program: Program, sessionId: string, { fakes }: { fakes?: string } = {}): string[] {
  if (fakes === undefined) return programPrompts(program, sessionId);
  const file = join(fakes, program === "claude" ? "claude-sessions" : "codex-threads", sessionId);
  if (!existsSync(file)) throw new Error(`no ${program} stand-in session file ${file}`);
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => {
      const message = JSON.parse(line) as { role?: string; text?: unknown };
      return message.role === "user" && typeof message.text === "string" ? [message.text] : [];
    });
}

/**
 * How many of the session's messages hold each prompt, by prompt. A finished turn's prompt held
 * more than once ran twice; one held never did not reach the program.
 */
export function sentTimes(sent: string[], prompts: string[]): Record<string, number> {
  return Object.fromEntries(prompts.map((prompt) => [prompt, sent.filter((text) => text.includes(prompt)).length]));
}
