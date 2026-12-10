// A world for the live stories: a git project and a sous home in a new temporary folder, and the
// built sous command run as a process on the real claude, with the caller's own login. HOME and
// CLAUDE_CONFIG_DIR stay as the caller has them, so claude finds the login and keeps its sessions
// where it always does. Every member runs on haiku at low effort, and assertHaiku proves it from
// the run's record and from the session files claude kept, in which no answer called the advisor.
// A story on Codex writes its agent with codexAgent, on gpt-6-luna at low effort, and assertLuna
// proves it from the run's record and from the rollout files Codex kept. A story on both programs
// uses assertModels, which checks each member by its program, and reportCost says what the world's
// sessions and rollouts spent.
//
// The world's bin folder holds a `sous` script that runs the built cli. Each sous the world starts
// has that folder first on its PATH, so a member's shell calls the same sous.
//
// Modeled on test/helpers/world.ts, which runs the same stories on the fake programs.

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { homePaths } from "../../src/home.js";
import { readMembers, readMessages, readRecord, readTranscript, runPaths, type RunPaths, type RunRecord, type TranscriptLine } from "../../src/store.js";

const HERE = dirname(fileURLToPath(import.meta.url));

/** The built sous: the package's bin. */
export const BIN = resolve(HERE, "../../dist/cli.js");

export const MODEL = "haiku";
export const EFFORT = "low";

/** What sous says to a member: the words the fake stories check too. */
export const CONTINUE = "Continue, or hand off when you are done.";
export const CONTINUE_TASK = "Continue the task.";
export const NOBODY = "Nobody is available. Decide yourself, write what you assumed in the notes, and go on.";

/** A minute is enough for any command but wait. */
const COMMAND_MS = 60_000;

/** How long sous wait waits for a run, in seconds. */
const WAIT_S = 300;

/** The --set flags that put these members of a prompt run on haiku at low effort. */
export const onHaiku = (...members: string[]): string[] => members.flatMap((member) => ["--set", `${member}.model=${MODEL}`, "--set", `${member}.effort=${EFFORT}`]);

/** The lines of a workflow member's options that put it on haiku at low effort, under its name. */
export const HAIKU_OPTIONS = [`    model: ${MODEL}`, `    effort: ${EFFORT}`];

/** The Codex model and effort of the stories on Codex. */
export const LUNA = "gpt-6-luna";
export const LUNA_EFFORT = "low";

/** An agent file on haiku at low effort, with these instructions. */
export const haikuAgent = (name: string, instructions: string): string => `---\nname: ${name}\nmodel: ${MODEL}\neffort: ${EFFORT}\n---\n${instructions}\n`;

/**
 * A Codex agent file, .codex/agents/<name>.toml, on gpt-6-luna at low effort, with these
 * instructions. sous reads model, model_reasoning_effort and developer_instructions from it. A JSON
 * string is a valid TOML basic string.
 */
export const codexAgent = (name: string, instructions: string): string =>
  [`name = ${JSON.stringify(name)}`, `model = ${JSON.stringify(LUNA)}`, `model_reasoning_effort = ${JSON.stringify(LUNA_EFFORT)}`, `developer_instructions = ${JSON.stringify(instructions)}`, ""].join("\n");

/** The words that end each agent's instructions, so it does only what the story needs. */
export const ONLY = "Read no files, run no commands, and do nothing else.";

/** The check on the route to the reviewer in stories 4 and 15: it passes once fixed.txt exists. */
export const CHECK = "test -f fixed.txt && echo 'checks passed: 12 tests' || { echo 'fixed.txt is missing'; exit 1; }";

/** The implementer of stories 4 and 15: a handoff the check refuses, the file, then a handoff that goes through. */
export const GATED_IMPLEMENTER = [
  "You are the implementer of a test team. Do these three steps in order, one at a time, and nothing else.",
  '1. Before you make any file, call the tool mcp__sous__handoff with to "reviewer" and message "READY". The call is refused, since the check on the route finds no fixed.txt yet.',
  "2. Write the file fixed.txt in the current folder, holding the one line: fixed",
  '3. Call the tool mcp__sous__handoff with to "reviewer" and message "READY-WITH-FILE", then end your turn.',
].join("\n");

/** A workflow whose route to the reviewer runs CHECK. */
export const gated = (): string =>
  [
    "---",
    "start: implementer",
    "team:",
    "  implementer:",
    ...HAIKU_OPTIONS,
    "    to:",
    `      reviewer: { run: "${CHECK.replaceAll('"', '\\"')}" }`,
    "  reviewer:",
    ...HAIKU_OPTIONS,
    "    to: [done]",
    "---",
    "Follow your own instructions exactly.",
    "",
  ].join("\n");

/**
 * The markers of a Claude Code session and SOUS_HOME, which a person's own shell does not have.
 * SOUS_MEMBER and SOUS_RUN_ID mark a member's process, so a story started from a member's shell
 * runs as the person. NODE_TEST_CONTEXT would make a `node --test` that a run starts think it is
 * inside this test.
 */
const DROPPED = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_EXECPATH",
  "SOUS_HOME",
  "SOUS_MEMBER",
  "SOUS_RUN_ID",
  "NODE_TEST_CONTEXT",
];

/** The caller's environment as a person's shell has it, with the world's sous home, and the bin folder first on PATH. */
function personEnv(home: string, bin: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of DROPPED) delete env[name];
  env.SOUS_HOME = home;
  env.PATH = `${bin}${delimiter}${env.PATH ?? ""}`;
  return env;
}

/** Where claude keeps its sessions: the caller's config folder. */
const CLAUDE_CONFIG = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/** Claude Code keeps a folder's sessions in projects/<the folder's path, each character other than a letter or a digit a dash>. */
const encoded = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-");

/**
 * The name of the advisor tool claude offers each session. Its definition names a model of its own,
 * claude-opus-5-5 on this account, so a call to it would answer on a model other than haiku.
 */
const ADVISOR = "advisor";

export interface SousResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** One session claude kept: its user texts and the model of each of its answers. */
export interface Session {
  id: string;
  file: string;
  /** A session of a subagent the program started inside a turn. */
  subagent: boolean;
  /** The text of each user message, in order: prompts, notes and lines the person typed. */
  texts: string[];
  /** The text of each message claude took in during a running turn, which it keeps as a queued_command attachment. */
  queued: string[];
  /** The model of each answer, but the program's own synthetic ones. */
  models: string[];
  /** The name of each tool the answers called, server tools such as the advisor too. */
  calls: string[];
  /** The name of each tool, in the requests claude kept, whose definition names a model of its own. */
  advisors: string[];
  /** What the session cost in dollars, from the last cost line claude kept, when it kept one. */
  costUsd?: number;
}

/** One turn of a member, from the run's transcript. */
export interface Turn {
  turn: number;
  /** The prompt sous sent: the first user text of the turn. */
  prompt: string;
  lines: TranscriptLine[];
}

/** A tmux server of the world's own, with the person's environment, and one session in it. */
export interface Terminal {
  /** Starts the session in cwd, running the shell line. */
  start(cwd: string, line: string): void;
  screen(): string;
  /** Types text, then Enter a second later. */
  type(text: string): Promise<void>;
  keys(...keys: string[]): void;
  stop(): void;
}

export interface LiveWorld {
  dir: string;
  projectDir: string;
  home: string;
  workflow(name: string, text: string): void;
  /** Writes an agent file: .claude/agents/<name>.md, or .codex/agents/<name>.toml for codex. */
  agent(name: string, text: string, program?: "claude" | "codex"): void;
  write(path: string, text: string): void;
  /** Writes the file into the project and commits it, so a new worktree has it. */
  commit(path: string, text: string, executable?: boolean): void;
  git(cwd: string, ...args: string[]): string;
  sous(...args: string[]): Promise<SousResult>;
  /** Runs sous in another folder of the world, such as a copy of an example. */
  sousIn(cwd: string, ...args: string[]): Promise<SousResult>;
  /** Starts a run without waiting and gives its id. */
  start(...args: string[]): Promise<string>;
  /** sous wait on the run, for five minutes at most. */
  wait(id: string): Promise<SousResult>;
  /** sous run --wait --json, and what it printed. */
  runToEnd(...args: string[]): Promise<{ id: string; status: string; result?: string; reason?: string }>;
  until(what: string, check: () => boolean, timeoutMs?: number): Promise<void>;
  /** Starts sous serve --no-open --port 0 with `args` after it, and gives the page's address once it prints it. */
  serve(args?: string[]): Promise<string>;
  /** A tmux server of the world's own. The world stops it when it closes. */
  terminal(): Terminal;
  /** Every session claude kept for a folder inside the world. */
  sessions(): Session[];
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function readSession(file: string, subagent: boolean): Session {
  const texts: string[] = [];
  const queued: string[] = [];
  const models: string[] = [];
  const calls: string[] = [];
  const advisors: string[] = [];
  let costUsd: number | undefined;
  for (const text of readFileSync(file, "utf8").split("\n")) {
    if (!text.trim()) continue;
    let line: {
      type?: string;
      totalCostUSD?: number;
      isMeta?: boolean;
      message?: { role?: string; model?: string; content?: unknown };
      attachment?: { type?: string; prompt?: Array<{ type?: string; text?: string }> };
      shape?: { tools?: Array<{ type?: string; name?: string; model?: string }> };
    };
    try {
      line = JSON.parse(text) as typeof line;
    } catch {
      continue;
    }
    if (line.type === "cost-state" && typeof line.totalCostUSD === "number") costUsd = line.totalCostUSD;
    if (line.type === "attachment" && line.attachment?.type === "queued_command")
      for (const block of line.attachment.prompt ?? []) if (block.type === "text" && typeof block.text === "string") queued.push(block.text);
    if (line.type === "api-request-shape")
      for (const tool of line.shape?.tools ?? []) if (tool.name && (tool.model || tool.type?.startsWith(ADVISOR))) advisors.push(tool.name);
    if (line.type === "assistant" && line.message?.model && line.message.model !== "<synthetic>") models.push(line.message.model);
    if (line.type === "assistant" && Array.isArray(line.message?.content))
      for (const block of line.message.content as Array<{ type?: string; name?: string }>)
        if ((block.type === "tool_use" || block.type === "server_tool_use") && typeof block.name === "string") calls.push(block.name);
    if (line.type !== "user" || line.isMeta || line.message?.role !== "user") continue;
    const content = line.message.content;
    if (typeof content === "string") texts.push(content);
    else if (Array.isArray(content)) for (const block of content as Array<{ type?: string; text?: string }>) if (block.type === "text" && typeof block.text === "string") texts.push(block.text);
  }
  return { id: file.split("/").at(-1)!.replace(/\.jsonl$/, ""), file, subagent, texts, queued, models, calls, advisors, ...(costUsd === undefined ? {} : { costUsd }) };
}

/** Each .jsonl file under the folder, searched depth first, with whether it is a subagent's. */
function sessionFiles(folder: string, subagent = false): Array<{ file: string; subagent: boolean }> {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return sessionFiles(path, subagent || name === "subagents");
    return name.endsWith(".jsonl") ? [{ file: path, subagent }] : [];
  });
}

/**
 * Every session claude kept for a folder inside dir, the sessions of the programs' own subagents
 * and of a person's join too. Reads them from the caller's projects folder unless told another.
 */
export function sessionsIn(dir: string, projects = join(CLAUDE_CONFIG, "projects")): Session[] {
  if (!existsSync(projects)) return [];
  const prefix = encoded(dir);
  return readdirSync(projects)
    .filter((name) => name === prefix || name.startsWith(`${prefix}-`))
    .flatMap((name) => sessionFiles(join(projects, name)))
    .map(({ file, subagent }) => readSession(file, subagent));
}

const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * A new world. It closes when the test ends. With ownTmp, the processes the world starts get a
 * TMPDIR of their own, the folder tmp in the world. Codex lets a member write its TMPDIR, so the
 * world's sous home then lies outside what a Codex member may write without asking, as ~/.sous does.
 */
export function liveWorld(t: TestContext, options: { ownTmp?: boolean } = {}): LiveWorld {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "sous-live-")));
  t.diagnostic(`world: ${dir}`);
  const home = join(dir, "home");
  mkdirSync(home);
  if (process.env.SOUS_LIVE_CLAUDE) writeFileSync(join(home, "config.json"), JSON.stringify({ claudePath: process.env.SOUS_LIVE_CLAUDE }));

  const projectDir = join(dir, "project");
  mkdirSync(projectDir);
  git(projectDir, "init", "--quiet", "--initial-branch=main");
  git(projectDir, "config", "user.name", "Test");
  git(projectDir, "config", "user.email", "test@example.com");
  writeFileSync(join(projectDir, "README.md"), "A test project.\n");
  git(projectDir, "add", "README.md");
  git(projectDir, "commit", "--quiet", "-m", "First commit");
  // Workflows and agents stay out of the project's changes.
  writeFileSync(join(projectDir, ".git", "info", "exclude"), ".sous/\n.claude/\n.codex/\n");

  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "sous"), `#!/bin/sh\nexec ${[process.execPath, BIN].map(quote).join(" ")} "$@"\n`);
  chmodSync(join(bin, "sous"), 0o755);

  const env = personEnv(home, bin);
  if (options.ownTmp) {
    env.TMPDIR = join(dir, "tmp");
    mkdirSync(env.TMPDIR);
  }
  const running = new Set<ChildProcess>();
  const terminals: Terminal[] = [];

  const write = (path: string, text: string) => {
    const file = join(projectDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  const spawnSous = (args: string[], cwd = projectDir) => {
    const child = spawn(process.execPath, [BIN, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    return child;
  };

  const sousWith = (timeoutMs: number, args: string[], cwd = projectDir) => {
    const child = spawnSous(args, cwd);
    let stdout = "";
    let stderr = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    return new Promise<SousResult>((done, fail) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        fail(new Error(`sous ${args.join(" ")} ran past ${timeoutMs} ms.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      }, timeoutMs);
      child.on("error", fail);
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        running.delete(child);
        done({ code: code ?? (signal ? 128 : 1), stdout, stderr });
      });
    });
  };
  const sous = (...args: string[]) => sousWith(COMMAND_MS, args);
  const longWait = (WAIT_S + 30) * 1000;

  const serve = (args: string[] = []) => {
    const child = spawnSous(["serve", "--no-open", "--port", "0", ...args]);
    let stdout = "";
    let stderr = "";
    return new Promise<string>((ready, fail) => {
      const timer = setTimeout(() => fail(new Error(`sous serve printed no address in 30 seconds.\nstdout:\n${stdout}\nstderr:\n${stderr}`)), 30_000);
      child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
        const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(stdout)?.[0];
        if (url === undefined) return;
        clearTimeout(timer);
        ready(url);
      });
      child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
      child.on("close", (code) => {
        clearTimeout(timer);
        running.delete(child);
        fail(new Error(`sous serve ended with code ${code} before it printed its address.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      });
    });
  };

  const terminal = (): Terminal => {
    const socket = `sous-live-${process.pid}-${terminals.length}`;
    const run = (...args: string[]) => {
      const out = spawnSync("tmux", ["-L", socket, ...args], { env, encoding: "utf8" });
      if (out.status !== 0) throw new Error(`tmux ${args[0]} failed: ${out.stderr}`);
      return out.stdout;
    };
    // tmux leaves its socket file behind when its server is killed, so stop removes it.
    let socketPath: string | undefined;
    const one: Terminal = {
      start: (cwd, line) => {
        run("new-session", "-d", "-s", "person", "-x", "200", "-y", "50", "-c", cwd, line);
        socketPath = run("display-message", "-p", "#{socket_path}").trim();
      },
      screen: () => run("capture-pane", "-p", "-t", "person"),
      type: async (text) => {
        run("send-keys", "-t", "person", "-l", text);
        await new Promise((done) => setTimeout(done, 1_000));
        run("send-keys", "-t", "person", "Enter");
      },
      keys: (...keys) => void run("send-keys", "-t", "person", ...keys),
      stop: () => {
        spawnSync("tmux", ["-L", socket, "kill-server"], { env });
        if (socketPath) rmSync(socketPath, { force: true });
      },
    };
    terminals.push(one);
    return one;
  };

  const sessions = (): Session[] => sessionsIn(dir);

  // Stops each tmux server, each sous command still running, and each run's worker with its
  // process group, which holds the programs it started.
  t.after(() => {
    for (const one of terminals) one.stop();
    for (const child of running) child.kill("SIGKILL");
    const runs = join(home, "runs");
    if (!existsSync(runs)) return;
    for (const id of readdirSync(runs)) {
      const file = join(runs, id, "run.json");
      if (!existsSync(file)) continue;
      const pid = (JSON.parse(readFileSync(file, "utf8")) as { pid?: number }).pid;
      if (pid === undefined) continue;
      for (const target of [-pid, pid]) {
        try {
          process.kill(target, "SIGKILL");
        } catch {
          // The process or its group has ended already.
        }
      }
    }
  });

  return {
    dir,
    projectDir,
    home,
    workflow: (name, text) => write(join(".sous", "workflows", `${name}.md`), text),
    agent: (name, text, program = "claude") => write(program === "claude" ? join(".claude", "agents", `${name}.md`) : join(".codex", "agents", `${name}.toml`), text),
    write,
    commit(path, text, executable = false) {
      write(path, text);
      if (executable) chmodSync(join(projectDir, path), 0o755);
      git(projectDir, "add", path);
      git(projectDir, "commit", "--quiet", "-m", `Add ${path}`);
    },
    git,
    sous,
    sousIn: (cwd, ...args) => sousWith(COMMAND_MS, args, cwd),
    async start(...args) {
      const started = await sous("run", ...args);
      assert.equal(started.code, 0, `sous run failed.\nstdout:\n${started.stdout}\nstderr:\n${started.stderr}`);
      return started.stdout.trim();
    },
    wait: (id) => sousWith(longWait, ["wait", id, "--timeout", String(WAIT_S)]),
    async runToEnd(...args) {
      const ran = await sousWith(longWait, ["run", "--wait", "--json", "--timeout", String(WAIT_S), ...args]);
      assert.equal(ran.code, 0, `sous run --wait failed.\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
      return JSON.parse(ran.stdout) as { id: string; status: string; result?: string };
    },
    async until(what, check, timeoutMs = 180_000) {
      const end = Date.now() + timeoutMs;
      while (!check()) {
        if (Date.now() > end) throw new Error(`Waited ${timeoutMs} ms for ${what}.`);
        await new Promise((r) => setTimeout(r, 250));
      }
    },
    serve,
    terminal,
    sessions,
  };
}

/** The shell line that runs sous with these words, for a terminal. */
export const sousLine = (...args: string[]): string => [process.execPath, BIN, ...args].map(quote).join(" ");

/**
 * A script the project commits, which waits the seconds it is given, as a long task does. The Bash
 * tool of Claude Code blocks a plain `sleep` in the foreground, so the agents run this instead.
 */
export function addWaitScript(w: LiveWorld): void {
  w.commit("wait.sh", '#!/bin/sh\n# Waits the given number of seconds, as a long task does.\nsleep "$1"\necho "waited $1 seconds"\n', true);
}

export function runOf(w: LiveWorld, id: string): RunPaths {
  return runPaths(homePaths(w.home), id);
}

export function recordOf(w: LiveWorld, id: string): RunRecord {
  const record = readRecord(runOf(w, id));
  assert.ok(record, `run ${id} has a record`);
  return record;
}

/** The run's messages as [seq, from, to, text] rows. */
export function thread(w: LiveWorld, id: string): Array<[number, string, string, string]> {
  return readMessages(runOf(w, id)).map((m) => [m.seq, m.from, m.to, m.text]);
}

/** The member's turns, from the run's transcript. */
export function turnsOf(w: LiveWorld, id: string, member: string): Turn[] {
  const turns = new Map<number, TranscriptLine[]>();
  for (const line of readTranscript(runOf(w, id), member)) turns.set(line.turn ?? 0, [...(turns.get(line.turn ?? 0) ?? []), line]);
  return [...turns]
    .sort(([a], [b]) => a - b)
    .map(([turn, lines]) => ({ turn, prompt: lines.find((line) => line.role === "user" && line.kind === "text")?.text ?? "", lines }));
}

/** True once the member's transcript has a tool call whose text matches. */
export function called(w: LiveWorld, id: string, member: string, text: RegExp): boolean {
  return readTranscript(runOf(w, id), member).some((line) => line.kind === "toolCall" && text.test(line.text));
}

/** The member's session id, from the run's members file. */
export function sessionOf(w: LiveWorld, id: string, member: string): string {
  const sessionId = readMembers(runOf(w, id))[member]?.sessionId;
  assert.ok(sessionId, `${member} of run ${id} has a session`);
  return sessionId;
}

/** The session claude kept under this id, top-level sessions only. */
export function sessionById(w: LiveWorld, sessionId: string): Session {
  const session = w.sessions().find((one) => one.id === sessionId && !one.subagent);
  assert.ok(session, `claude kept the session ${sessionId}`);
  return session;
}

/** What sous status --json says of a run. */
export async function statusOf(w: LiveWorld, id: string): Promise<{ status: string; result?: string; members: Record<string, { sessionId?: string }> }> {
  const shown = await w.sous("status", id, "--json");
  assert.equal(shown.code, 0, shown.stderr);
  return JSON.parse(shown.stdout) as { status: string; result?: string; members: Record<string, { sessionId?: string }> };
}

/** How many read markers messages.jsonl holds for each seq. */
export function readMarks(w: LiveWorld, id: string): Map<number, number> {
  const marks = new Map<number, number>();
  for (const line of readFileSync(runOf(w, id).messages, "utf8").split("\n").filter(Boolean)) {
    const read = (JSON.parse(line) as { read?: number }).read;
    if (read !== undefined) marks.set(read, (marks.get(read) ?? 0) + 1);
  }
  return marks;
}

/** The run and each of its helper runs, depth first. */
function runAndHelpers(w: LiveWorld, id: string): RunRecord[] {
  const record = recordOf(w, id);
  return [record, ...(record.helpers ?? []).flatMap((helper) => runAndHelpers(w, helper.id))];
}

/**
 * Checks that every member of each run and of its helper runs ran on haiku at low effort. Each
 * record says the model and the effort its members' turns get, each session the members files name
 * is a file claude kept with answers in it, and every answer in every session claude kept for the
 * world's folders, the programs' own subagents too, came from a haiku model. No answer in those
 * sessions called the advisor, which answers on a model of its own. Says in the test's output how
 * many sessions, answers and tool calls it checked.
 */
export function assertHaiku(t: TestContext, w: LiveWorld, ...ids: string[]): void {
  for (const record of ids.flatMap((id) => runAndHelpers(w, id))) {
    for (const [name, member] of Object.entries(record.team.members)) {
      const agent = record.agents[name];
      assert.equal(member.model ?? agent?.model, MODEL, `${name} of run ${record.id} runs on ${MODEL}`);
      assert.equal(member.effort ?? agent?.effort, EFFORT, `${name} of run ${record.id} runs at ${EFFORT} effort`);
    }
    for (const [name, state] of Object.entries(readMembers(runOf(w, record.id)))) {
      if (state.sessionId) assert.ok(sessionById(w, state.sessionId).models.length > 0, `${name} of run ${record.id} has answers in its session`);
    }
  }
  const sessions = w.sessions();
  assert.ok(sessions.length > 0, "claude kept the runs' sessions");
  const models = new Set<string>();
  for (const session of sessions) {
    for (const model of session.models) {
      assert.match(model, /haiku/, `${session.file} ran on ${model}`);
      models.add(model);
    }
  }
  const answers = sessions.reduce((sum, session) => sum + session.models.length, 0);
  const advisors = new Set([ADVISOR, ...sessions.flatMap((session) => session.advisors)]);
  for (const session of sessions) {
    for (const name of session.calls) assert.ok(!advisors.has(name), `${session.file} called the ${name} tool, which answers on a model of its own`);
  }
  const calls = sessions.reduce((sum, session) => sum + session.calls.length, 0);
  t.diagnostic(`models: ${sessions.length} sessions, ${answers} answers, all on ${[...models].join(", ")}; ${calls} tool calls, none to ${[...advisors].join(" or ")}`);
}

/** Where Codex keeps its rollouts: the caller's CODEX_HOME, or ~/.codex. */
const CODEX_SESSIONS = join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");

/** One rollout Codex kept: its thread, its folder, and the model and effort of each turn. */
export interface Rollout {
  id: string;
  file: string;
  cwd: string;
  /** What started the thread when it is not a session of its own, such as guardian_review for Codex's reviewer of a request to escalate. */
  source?: string;
  /** The thread a review or a subagent works for. */
  parent?: string;
  /** The model and the effort of each turn, from its turn_context line. */
  turns: Array<{ model?: string; effort?: string }>;
  /** How many messages the model answered with. */
  answers: number;
  /** The text of each answer, in order. A review answers with JSON that holds its outcome. */
  answerTexts: string[];
  /** The text of each user message, in order: notes, prompts and messages steered into a turn. */
  texts: string[];
  /** Each call that runs a shell command, as the model wrote it, and whether it asked to run outside the sandbox. */
  shell: Array<{ input: string; escalated: boolean }>;
  /** Each shell command that ran, with its exit code and what it printed. */
  commands: Array<{ command: string; exitCode?: number; output: string }>;
  /** The thread's tokens, from the last count Codex kept. */
  tokens?: { input: number; cached: number; output: number };
}

/** The text of each text part of a message's content. */
const partTexts = (content: unknown): string[] =>
  Array.isArray(content) ? (content as Array<{ text?: unknown }>).flatMap((part) => (typeof part.text === "string" ? [part.text] : [])) : [];

function readRollout(file: string): Rollout {
  let meta: { id?: string; cwd?: string; thread_source?: string; parent_thread_id?: string } = {};
  const turns: Rollout["turns"] = [];
  const answerTexts: string[] = [];
  const texts: string[] = [];
  const shell: Rollout["shell"] = [];
  const commands: Rollout["commands"] = [];
  let tokens: Rollout["tokens"];
  for (const text of readFileSync(file, "utf8").split("\n")) {
    if (!text.trim()) continue;
    let line: { type?: string; payload?: Record<string, unknown> };
    try {
      line = JSON.parse(text) as typeof line;
    } catch {
      continue;
    }
    const payload = line.payload ?? {};
    if (line.type === "session_meta") meta = payload as typeof meta;
    if (line.type === "turn_context") turns.push({ model: payload.model as string | undefined, effort: payload.effort as string | undefined });
    if (line.type === "response_item" && payload.type === "message" && payload.role === "assistant") answerTexts.push(partTexts(payload.content).join(""));
    if (line.type === "response_item" && payload.type === "message" && payload.role === "user") texts.push(...partTexts(payload.content));
    if (line.type === "response_item" && (payload.type === "custom_tool_call" || payload.type === "function_call")) {
      const input = String(payload.input ?? payload.arguments ?? "");
      if (/exec_command|shell/.test(`${String(payload.name)} ${input}`)) shell.push({ input, escalated: input.includes("require_escalated") });
    }
    const item = payload.item as { type?: string; command?: string[]; exit_code?: number; aggregated_output?: string } | undefined;
    if (line.type === "event_msg" && payload.type === "item_completed" && item?.type === "CommandExecution")
      commands.push({ command: item.command?.at(-1) ?? "", ...(item.exit_code === undefined ? {} : { exitCode: item.exit_code }), output: item.aggregated_output ?? "" });
    const total = (payload.info as { total_token_usage?: { input_tokens: number; cached_input_tokens: number; output_tokens: number } } | undefined)?.total_token_usage;
    if (line.type === "event_msg" && payload.type === "token_count" && total) tokens = { input: total.input_tokens, cached: total.cached_input_tokens, output: total.output_tokens };
  }
  return {
    id: meta.id ?? "",
    file,
    cwd: meta.cwd ?? "",
    ...(meta.thread_source === undefined ? {} : { source: meta.thread_source }),
    ...(meta.parent_thread_id === undefined ? {} : { parent: meta.parent_thread_id }),
    turns,
    answers: answerTexts.length,
    answerTexts,
    texts,
    shell,
    commands,
    ...(tokens ? { tokens } : {}),
  };
}

/**
 * Every rollout Codex kept since `since` for a folder inside dir. Codex files a rollout under
 * sessions/<year>/<month>/<day> of the local date it began, so only the days from the day before
 * `since` on are read.
 */
export function rolloutsIn(dir: string, since: Date, sessions = CODEX_SESSIONS): Rollout[] {
  const pad = (n: number) => String(n).padStart(2, "0");
  const days: string[] = [];
  for (let day = new Date(since.getFullYear(), since.getMonth(), since.getDate() - 1); day <= new Date(); day.setDate(day.getDate() + 1))
    days.push(join(sessions, String(day.getFullYear()), pad(day.getMonth() + 1), pad(day.getDate())));
  return days
    .filter((folder) => existsSync(folder))
    .flatMap((folder) => readdirSync(folder).filter((name) => name.endsWith(".jsonl")).map((name) => join(folder, name)))
    .filter((file) => statSync(file).mtimeMs >= since.getTime())
    .map(readRollout)
    .filter((rollout) => rollout.cwd === dir || rollout.cwd.startsWith(`${dir}/`));
}

/**
 * Checks that every member of each run and of its helper runs ran on Codex, on gpt-6-luna at low
 * effort. Each record says the member's agent is a Codex agent with that model and effort, each
 * thread the members files name is a rollout Codex kept with turns and answers in it, and every
 * turn of every rollout Codex kept for the world's folders since the world began, subagents' too,
 * ran on gpt-6-luna at low effort. Says in the test's output how many rollouts, turns and answers
 * it checked.
 */
export function assertLuna(t: TestContext, w: LiveWorld, since: Date, ...ids: string[]): void {
  const rollouts = rolloutsIn(w.dir, since);
  for (const record of ids.flatMap((id) => runAndHelpers(w, id))) {
    for (const [name, member] of Object.entries(record.team.members)) {
      const agent = record.agents[name];
      assert.equal(agent?.program, "codex", `${name} of run ${record.id} runs on Codex`);
      assert.equal(member.model ?? agent?.model, LUNA, `${name} of run ${record.id} runs on ${LUNA}`);
      assert.equal(member.effort ?? agent?.effort, LUNA_EFFORT, `${name} of run ${record.id} runs at ${LUNA_EFFORT} effort`);
    }
    for (const [name, state] of Object.entries(readMembers(runOf(w, record.id)))) {
      if (!state.sessionId) continue;
      const kept = rollouts.find((rollout) => rollout.id === state.sessionId);
      assert.ok(kept, `Codex kept the thread ${state.sessionId} of ${name} of run ${record.id}`);
      assert.ok(kept.turns.length > 0 && kept.answers > 0, `${name} of run ${record.id} has turns and answers in its rollout`);
    }
  }
  assert.ok(rollouts.length > 0, "Codex kept the runs' rollouts");
  for (const rollout of rollouts) {
    for (const turn of rollout.turns) {
      assert.equal(turn.model, LUNA, `${rollout.file} has a turn on ${turn.model}`);
      assert.equal(turn.effort, LUNA_EFFORT, `${rollout.file} has a turn at ${turn.effort} effort`);
    }
  }
  const turns = rollouts.reduce((sum, rollout) => sum + rollout.turns.length, 0);
  const answers = rollouts.reduce((sum, rollout) => sum + rollout.answers, 0);
  t.diagnostic(`models: ${rollouts.length} rollouts, ${turns} turns and ${answers} answers, all on ${LUNA} at ${LUNA_EFFORT} effort`);
}

/** The thread source of a rollout Codex's reviewer kept, when it judged a member's request to run a command outside the sandbox. */
export const REVIEW = "guardian_review";

/** The model Codex's reviewer runs on. Neither sous nor the member chooses it. */
const REVIEW_MODEL = "codex-auto-review";

/**
 * Checks a world whose runs use both programs: every member of each run and of its helper runs is
 * on haiku at low effort on Claude Code, or on gpt-6-luna at low effort on Codex, by its program.
 * Each session the members files name has answers in it. Every answer of every session claude kept
 * for the world's folders came from a haiku model and called no advisor, and every turn of every
 * rollout Codex kept for them since `since` ran on gpt-6-luna at low effort. The one exception is a
 * review: Codex's reviewer judges a member's request to run a command outside the sandbox on a model
 * of its own, in a rollout whose parent is a member's thread. The check counts the reviews apart and
 * says their models in the test's output.
 */
export function assertModels(t: TestContext, w: LiveWorld, since: Date, ...ids: string[]): void {
  const rollouts = rolloutsIn(w.dir, since);
  const sessions = w.sessions();
  const threads = new Set<string>();
  for (const record of ids.flatMap((id) => runAndHelpers(w, id))) {
    const members = readMembers(runOf(w, record.id));
    for (const [name, member] of Object.entries(record.team.members)) {
      const agent = record.agents[name];
      const program = agent?.program ?? member.harness ?? "claude";
      const [model, effort] = program === "codex" ? [LUNA, LUNA_EFFORT] : [MODEL, EFFORT];
      assert.equal(member.model ?? agent?.model, model, `${name} of run ${record.id} runs on ${model}`);
      assert.equal(member.effort ?? agent?.effort, effort, `${name} of run ${record.id} runs at ${effort} effort`);
      const sessionId = members[name]?.sessionId;
      if (!sessionId) continue;
      if (program === "codex") {
        const kept = rollouts.find((rollout) => rollout.id === sessionId);
        assert.ok(kept && kept.turns.length > 0 && kept.answers > 0, `${name} of run ${record.id} has turns and answers in its rollout ${sessionId}`);
        threads.add(sessionId);
      } else assert.ok(sessionById(w, sessionId).models.length > 0, `${name} of run ${record.id} has answers in its session`);
    }
  }
  const claudeModels = new Set<string>();
  const advisors = new Set([ADVISOR, ...sessions.flatMap((session) => session.advisors)]);
  for (const session of sessions) {
    for (const model of session.models) {
      assert.match(model, /haiku/, `${session.file} ran on ${model}`);
      claudeModels.add(model);
    }
    for (const name of session.calls) assert.ok(!advisors.has(name), `${session.file} called the ${name} tool, which answers on a model of its own`);
  }
  const reviews = rollouts.filter((rollout) => rollout.source === REVIEW);
  for (const review of reviews) {
    assert.ok(review.parent && threads.has(review.parent), `the review ${review.file} judged a member's request`);
    for (const turn of review.turns) assert.equal(turn.model, REVIEW_MODEL, `${review.file} has a turn on ${turn.model}`);
  }
  const own = rollouts.filter((rollout) => rollout.source !== REVIEW);
  for (const rollout of own) {
    for (const turn of rollout.turns) {
      assert.equal(turn.model, LUNA, `${rollout.file} has a turn on ${turn.model}`);
      assert.equal(turn.effort, LUNA_EFFORT, `${rollout.file} has a turn at ${turn.effort} effort`);
    }
  }
  const answers = sessions.reduce((sum, session) => sum + session.models.length, 0);
  const turns = own.reduce((sum, rollout) => sum + rollout.turns.length, 0);
  const reviewTurns = reviews.flatMap((review) => review.turns.map((turn) => `${turn.model} at ${turn.effort} effort`));
  t.diagnostic(
    `models: ${sessions.length} Claude Code sessions with ${answers} answers, all on ${[...claudeModels].join(", ") || "none"}, none calling ${[...advisors].join(" or ")}; ${own.length} Codex rollouts with ${turns} turns, all on ${LUNA} at ${LUNA_EFFORT} effort; ${reviews.length} reviews by Codex's reviewer${reviewTurns.length > 0 ? `, on ${[...new Set(reviewTurns)].join(", ")}` : ""}`,
  );
}

/** Says in the test's output what the world's sessions and rollouts since `since` spent: dollars for Claude Code, tokens for Codex. */
export function reportCost(t: TestContext, w: LiveWorld, since: Date): void {
  const sessions = w.sessions();
  const priced = sessions.filter((session) => session.costUsd !== undefined);
  const dollars = priced.reduce((sum, session) => sum + session.costUsd!, 0);
  const rollouts = rolloutsIn(w.dir, since);
  const sum = (key: "input" | "cached" | "output") => rollouts.reduce((total, rollout) => total + (rollout.tokens?.[key] ?? 0), 0);
  t.diagnostic(
    `cost: Claude Code $${dollars.toFixed(4)} over ${priced.length} of ${sessions.length} sessions; Codex ${sum("input")} input tokens, ${sum("cached")} of them cached, and ${sum("output")} output tokens over ${rollouts.length} rollouts`,
  );
}

/** Says the run's id and the first line of its result in the test's output. */
export function report(t: TestContext, id: string, result: string): void {
  t.diagnostic(`run ${id}: ${result.split("\n")[0]}`);
}
