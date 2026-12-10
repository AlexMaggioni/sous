// A world for the story tests: a git project, a sous home whose programs are the fakes in
// test/fakes, and the real sous command run as a process of its own. A test makes a world,
// writes a workflow, agents and the fakes' rules, runs sous commands, and reads the fakes' log.
//
// The world lives in a new folder inside HOME, which test/with-temp-home.mjs points at a temp
// folder. Its folder holds the sous home, the project, the rules, the log and the fakes'
// sessions. sous runs from its source through tsx, so the tests need no build of packages/cli. A
// world made with { built: true } runs the built dist/cli.js instead, the file the package's bin
// names. pnpm test builds it first.
//
// The world's bin folder holds a `sous` script that runs the same sous, from source or built. Each
// sous the world starts has that folder first on its PATH, so a fake turn's shell and a route
// command can call `sous` as a member's shell would.

import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { homePaths } from "../../src/home.js";
import { listRuns, readMessages, readRecord, runPaths, type RunPaths, type RunRecord } from "../../src/store.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKES = resolve(HERE, "../../../../test/fakes");
const BIN = resolve(HERE, "../../src/cli.ts");
const BUILT = resolve(HERE, "../../dist/cli.js");
/** tsx's loader, by its full URL, since the project folder sous runs in cannot resolve it. */
const TSX = import.meta.resolve("tsx");
const HOLDER = resolve(HERE, "lock-holder.ts");

/** Variables of the test's own shell that would steer sous or the fakes away from the world.
 *  NODE_TEST_CONTEXT would make a `node --test` that a command runs think it is inside this test. */
const DROPPED = ["NODE_TEST_CONTEXT", "SOUS_HOME", "SOUS_RUN_ID", "SOUS_MEMBER", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION", "FAKE_PERSON", "FAKE_PERSON_WAIT"];

/** One rule of the fakes. test/fakes/lib.mjs lists every field. */
export interface FakeRule {
  /** A regex the prompt must match. */
  match?: string;
  /** A regex the session's system text must match. */
  system?: string;
  /** The turn's tool calls. A handoff is { tool: "handoff", args: { to, message } }. */
  calls?: Array<{ tool: string; args: Record<string, unknown>; server?: string }>;
  answer?: unknown;
  [field: string]: unknown;
}

/** One tool call a turn made, with the reply it got. */
export interface FakeCall {
  tool: string;
  args: Record<string, unknown>;
  reply?: { text?: string; isError?: boolean; status?: number; error?: string; refused?: string };
}

/** One line of the fakes' log. A turn's line has a prompt. */
export interface FakeLine {
  program: "claude" | "codex";
  pid?: number;
  sessionId?: string | null;
  cwd?: string;
  model?: string | null;
  effort?: string | null;
  resume?: boolean;
  /** Every text of the user message, joined with a newline. */
  prompt?: string;
  /** The texts one by one, when there are more than one. The last is the step's prompt. */
  texts?: string[];
  rule?: number | null;
  calls?: FakeCall[];
  appendSystemPrompt?: string | null;
  developerInstructions?: string | null;
  /** The session's system text, whichever program. The helper adds it. */
  system?: string | null;
  [field: string]: unknown;
}

/** What a sous command gave. */
export interface SousResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface World {
  /** The world's folder. */
  dir: string;
  /** The git project the commands run in, with one commit. */
  projectDir: string;
  /** The sous home, given to sous as SOUS_HOME. */
  home: string;
  logFile: string;
  /** Env that each sous the world starts from now on gets, under a call's own env, such as a fixture's HOME. */
  env: Record<string, string>;
  /** Write a workflow to the project's .sous/workflows/<name>.md. */
  workflow(name: string, text: string): void;
  /** Write an agent file: .claude/agents/<name>.md, or .codex/agents/<name>.toml for codex. */
  agent(name: string, text: string, program?: "claude" | "codex"): void;
  /** Write any file in the project, by its path from the project folder. */
  write(path: string, text: string): void;
  /** Replace the fakes' rules. A fake reads them on each request. */
  rules(rules: FakeRule[]): void;
  /** Run git in a folder, the project by default, and give what it prints, trimmed. */
  git(cwd: string, ...args: string[]): string;
  /** Run sous in the project and wait for it to exit. It fails the test after `timeoutMs`. */
  sous(...args: string[]): Promise<SousResult>;
  sousWith(options: { env?: Record<string, string>; timeoutMs?: number; cwd?: string }, ...args: string[]): Promise<SousResult>;
  /** Every line of the fakes' log so far, oldest first. */
  log(): FakeLine[];
  /** The turns' lines only: the lines with a prompt. */
  turns(): FakeLine[];
  /** Wait until `check` gives true, polling, or fail after `timeoutMs`. Each look also records each run worker's pid for close. */
  until(what: string, check: () => boolean, timeoutMs?: number): Promise<void>;
  /**
   * Start `sous serve --no-open --port 0` in `cwd`, the project by default, with `args` after it,
   * and give the page's address once it prints it. The server runs until the world closes.
   */
  serve(args?: string[], cwd?: string): Promise<string>;
  /**
   * Kill what the world started: sous commands still running, and each run worker the world saw in
   * a run's record, also one whose run's folder a test deleted since.
   */
  close(): void;
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A new world. It closes when the test `t` ends. With `built`, sous runs from dist/cli.js. */
export function world(t: { after(fn: () => void): void }, rules: FakeRule[] = [], options: { built?: boolean } = {}): World {
  if (options.built && !existsSync(BUILT)) throw new Error(`${BUILT} is missing. Build it with pnpm --filter @sous-run/cli build.`);
  const realHome = realpathSync(homedir());
  // A world outside a temp HOME would write into the person's real home folder.
  if (!realHome.startsWith(realpathSync(tmpdir()) + sep)) throw new Error(`HOME is ${realHome}, not a temp folder. Start the test through test/with-temp-home.mjs.`);
  const dir = mkdtempSync(join(realHome, "sous-world-"));
  const home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(join(home, "config.json"), JSON.stringify({ claudePath: join(FAKES, "claude"), codexPath: join(FAKES, "codex") }));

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
  const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
  const sousCommand = options.built ? [process.execPath, BUILT] : [process.execPath, "--import", TSX, BIN];
  writeFileSync(join(bin, "sous"), `#!/bin/sh\nexec ${sousCommand.map(quote).join(" ")} "$@"\n`);
  chmodSync(join(bin, "sous"), 0o755);

  const logFile = join(dir, "fake.log");
  const rulesFile = join(dir, "rules.json");
  writeFileSync(rulesFile, JSON.stringify(rules));
  const running = new Set<ChildProcess>();
  const worldEnv: Record<string, string> = {};

  // Each worker starts detached, as the leader of a process group that holds the fakes it starts.
  // The world records each worker's pid after every sous command and at each look of `until`, and
  // kills them all when it closes, so a worker whose run's folder a test deleted still ends. A
  // fixture's running run names the test's own process as its worker, which stays. sous writes a
  // record whole, through a rename, so a look never reads one half written.
  const workers = new Set<number>();
  const seeWorkers = () => {
    const paths = homePaths(home);
    for (const id of listRuns(paths)) {
      const pid = readRecord(runPaths(paths, id))?.pid;
      if (pid !== undefined && pid !== process.pid) workers.add(pid);
    }
  };

  const write = (path: string, text: string) => {
    const file = join(projectDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };

  /** Starts sous with these args in the world, as a child the world kills when it closes. */
  const spawnSous = (extra: { env?: Record<string, string>; cwd?: string }, args: string[]) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of DROPPED) delete env[name];
    Object.assign(env, worldEnv, { SOUS_HOME: home, FAKE_LOG: logFile, FAKE_RULES: rulesFile }, extra.env);
    env.PATH = `${bin}${delimiter}${env.PATH ?? ""}`;
    const command = options.built ? [BUILT, ...args] : ["--import", TSX, BIN, ...args];
    const child = spawn(process.execPath, command, { cwd: extra.cwd ?? projectDir, env, stdio: ["ignore", "pipe", "pipe"] });
    running.add(child);
    return child;
  };

  const sousWith = (extra: { env?: Record<string, string>; timeoutMs?: number; cwd?: string }, ...args: string[]) => {
    const child = spawnSous(extra, args);
    let stdout = "";
    let stderr = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const timeoutMs = extra.timeoutMs ?? 60_000;
    return new Promise<SousResult>((done, fail) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        fail(new Error(`sous ${args.join(" ")} ran past ${timeoutMs} ms.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      }, timeoutMs);
      child.on("error", fail);
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        running.delete(child);
        seeWorkers();
        done({ code: code ?? (signal ? 128 : 1), stdout, stderr });
      });
    });
  };

  const log = (): FakeLine[] =>
    existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((text) => {
            const line = JSON.parse(text) as FakeLine;
            const system = line.program === "claude" ? line.appendSystemPrompt : line.developerInstructions;
            return system === undefined ? line : { ...line, system };
          })
      : [];

  const serve = (args: string[] = [], cwd?: string) => {
    const child = spawnSous(cwd === undefined ? {} : { cwd }, ["serve", "--no-open", "--port", "0", ...args]);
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

  const close = () => {
    for (const child of running) child.kill("SIGKILL");
    seeWorkers();
    for (const pid of workers) {
      for (const target of [-pid, pid]) {
        try {
          process.kill(target, "SIGKILL");
        } catch {
          // The process or its group has ended already.
        }
      }
    }
  };
  t.after(close);

  return {
    dir,
    projectDir,
    home,
    logFile,
    env: worldEnv,
    workflow: (name, text) => write(join(".sous", "workflows", `${name}.md`), text),
    agent: (name, text, program = "claude") => write(program === "claude" ? join(".claude", "agents", `${name}.md`) : join(".codex", "agents", `${name}.toml`), text),
    write,
    rules: (next) => writeFileSync(rulesFile, JSON.stringify(next)),
    git: (cwd, ...args) => git(cwd, ...args),
    sous: (...args) => sousWith({}, ...args),
    sousWith,
    log,
    turns: () => log().filter((line) => typeof line.prompt === "string"),
    async until(what, check, timeoutMs = 30_000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        const met = check();
        seeWorkers();
        if (met) return;
        if (Date.now() > end) throw new Error(`Waited ${timeoutMs} ms for ${what}.`);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
    serve,
    close,
  };
}

/** A handoff call for a fake rule. */
export function handoff(message: string, to?: string): { tool: string; args: Record<string, unknown> } {
  return { tool: "handoff", args: to === undefined ? { message } : { to, message } };
}

/** sous as the member `member` of run `run` calls it, from that member's shell. */
export const sousAs = (w: World, member: string, run: string, ...args: string[]): Promise<SousResult> => w.sousWith({ env: { SOUS_MEMBER: member, SOUS_RUN_ID: run } }, ...args);

/** A start call for a fake rule. */
export function startCall(args: Record<string, unknown>): { tool: string; args: Record<string, unknown> } {
  return { tool: "start", args };
}

/** The text a turn's prompt ends with: the last text when the turn has a note, else the prompt. */
export const promptOf = (line: FakeLine): string => line.texts?.at(-1) ?? line.prompt!;

/** The turns of one member in the fakes' log, by the system text of its session. */
export function turnsOf(lines: FakeLine[], member: string): FakeLine[] {
  return lines.filter((line) => line.system?.startsWith(`You are ${member},`));
}

/** The member's turn whose prompt is `prompt`, once it is logged. The member is agent unless the call names another. */
export async function turnWith(w: World, prompt: string, member = "agent"): Promise<FakeLine> {
  await w.until(`${member}'s turn on "${prompt}"`, () => turnsOf(w.turns(), member).some((turn) => promptOf(turn) === prompt));
  return turnsOf(w.turns(), member).find((turn) => promptOf(turn) === prompt)!;
}

/** A shell command that waits until the file `name` is in the world's folder, so a turn that runs it waits there. */
export const waitFor = (w: World, name: string) => `while [ ! -f '${join(w.dir, name)}' ]; do sleep 0.1; done`;

/** Makes the file `name` in the world's folder, which a hold or waitFor waits for. */
export const release = (w: World, name: string) => writeFileSync(join(w.dir, name), "");

/** The texts of the steers the fakes logged in `state`, oldest first. */
export const steers = (w: World, state: "queued" | "read") => w.log().flatMap((line) => (line.steer !== undefined && line.state === state ? [(line.steer as { text: string }).text] : []));

/** The member's first turn, once the fakes log it. The member is agent unless the call names another. */
export async function firstTurn(w: World, member = "agent"): Promise<FakeLine> {
  await w.until(`${member}'s first turn`, () => turnsOf(w.turns(), member).length > 0);
  return turnsOf(w.turns(), member)[0]!;
}

/** Waits for the member's first turn to be logged, and gives the start calls of its turns so far, in order. */
export async function firstStarts(w: World, member: string): Promise<FakeCall[]> {
  await firstTurn(w, member);
  return turnsOf(w.turns(), member)
    .flatMap((turn) => turn.calls ?? [])
    .filter((call) => call.tool === "start");
}

/** Each call's reply as [isError, text]. */
export function repliesOf(calls: FakeCall[]): Array<[boolean, string | undefined]> {
  return calls.map((call) => [call.reply?.isError === true, call.reply?.text]);
}

/** A workflow file's text: its frontmatter lines, then its brief. */
export function workflowText(frontmatter: string[], brief: string): string {
  return ["---", ...frontmatter, "---", brief, ""].join("\n");
}

/** A workflow whose reviewer hands its draft to the person on a route that needs approval. */
export const REVIEW = workflowText(["team:", "  reviewer:", "    to:", "      person: { approval: true }", "      done: {}"], "Review the change.");

/**
 * The sentence start adds to a workflow file's problems when the helper's name it gives breaks the
 * rule of every helper's name.
 */
export const NAME_RULE = "A helper's name takes letters, digits, dashes and underscores. Set the file's `name` key to such a name.";

/**
 * Checks that the run ended with the agent's handoff "Nothing started.", and that no helper started
 * or sent a message: the thread holds the brief and that handoff only, the record lists no helper,
 * and sous status lists one run.
 */
export async function startedNothing(w: World, id: string): Promise<void> {
  const ended = await w.sous("wait", id);
  assert.equal(ended.stdout.trim(), "Nothing started.", ended.stderr);
  assert.deepEqual(
    readMessages(runOf(w, id)).map((message) => [message.from, message.to]),
    [
      ["person", "agent"],
      ["agent", "done"],
    ],
    "the brief and the agent's handoff only",
  );
  assert.equal(recordOf(w, id).helpers, undefined, "no helper entry");
  assert.equal((await w.sous("status")).stdout.trim().split("\n").length, 1, "no helper run");
}

/** The reply to a start that worked: the helper, its run and what it runs, where it works, then where its result comes. */
export function startedText(name: string, id: string, shape: string, place: string): string {
  return `Started the helper ${name}, run ${id}: ${shape} ${place} Its result comes to you as a message from ${name}. Go on with your work, or end your turn without a handoff to wait for the result.`;
}

/** The starter's first helper, by its entry in the starter's record. The call's reply says why when there is none. */
export function firstHelper(w: World, id: string, call: FakeCall | undefined): NonNullable<RunRecord["helpers"]>[number] {
  const helper = recordOf(w, id).helpers?.[0];
  assert.ok(helper, `no helper started: ${call?.reply?.text}`);
  return helper;
}

/**
 * The run's first helper, once the run lists it and the helper's record is there. The start lists
 * the helper before it writes the helper's record.
 */
export async function startedHelper(w: World, id: string): Promise<NonNullable<RunRecord["helpers"]>[number]> {
  await w.until(`run ${id} to start its helper`, () => {
    const helper = recordOf(w, id).helpers?.[0];
    return helper !== undefined && existsSync(runOf(w, helper.id).record);
  });
  return recordOf(w, id).helpers![0]!;
}

/** The run's helpers by name, once it lists `count` of them and each helper's record is there. */
export async function helpersBy(w: World, id: string, count: number): Promise<Record<string, string>> {
  await w.until(`run ${id} to start ${count} helpers`, () => {
    const helpers = recordOf(w, id).helpers ?? [];
    return helpers.length === count && helpers.every((helper) => readMessages(runOf(w, helper.id)).length > 0);
  });
  return Object.fromEntries(recordOf(w, id).helpers!.map((helper) => [helper.name, helper.id]));
}

/** The files of a run in the world's home. */
export function runOf(w: World, id: string): RunPaths {
  return runPaths(homePaths(w.home), id);
}

/** The run's record as sous wrote it. */
export function recordOf(w: World, id: string): RunRecord {
  const record = readRecord(runOf(w, id));
  assert.ok(record, `run ${id} has a record`);
  return record;
}

/** The run's messages as [seq, from, to, text] rows. */
export function thread(w: World, id: string): Array<[number, string, string, string]> {
  return readMessages(runOf(w, id)).map((m) => [m.seq, m.from, m.to, m.text]);
}

/** The run's messages from `name`, as [to, text, by] rows. */
export const messagesFrom = (w: World, id: string, name: string) => readMessages(runOf(w, id)).filter((m) => m.from === name).map((m) => [m.to, m.text, m.by]);

/** Waits until the helper run `id` reads its task, its first message. `who` names the helper in the wait's failure. */
export async function taskRead(w: World, id: string, who = "the helper"): Promise<void> {
  await w.until(`${who} to read its task`, () => readMessages(runOf(w, id))[0]?.read === true);
}

/** Starts a run with --wait --json and gives what it printed. */
export async function runToEnd(w: World, ...args: string[]): Promise<{ id: string; status: string; result?: string; reason?: string }> {
  const ran = await w.sous("run", "--wait", "--json", ...args);
  assert.equal(ran.code, 0, `sous run failed.\nstdout:\n${ran.stdout}\nstderr:\n${ran.stderr}`);
  return JSON.parse(ran.stdout) as { id: string; status: string; result?: string };
}

/** Starts a run without waiting and gives its id. */
export async function start(w: World, ...args: string[]): Promise<string> {
  const started = await w.sous("run", ...args);
  assert.equal(started.code, 0, `sous run failed.\nstdout:\n${started.stdout}\nstderr:\n${started.stderr}`);
  return started.stdout.trim();
}

/** True while a process with this id lives. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The ids of the live processes whose command line passes `match`. */
export function processes(match: (command: string) => boolean): number[] {
  return execFileSync("ps", ["-A", "-ww", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.trim() !== "" && match(line))
    .map((line) => Number.parseInt(line.trim(), 10));
}

/**
 * Takes the run's lock in a process of its own and gives a function that lets go of it. Each
 * process that waits for the lock meanwhile has its lock.<pid>.tmp file in the run's folder.
 */
export async function holdLock(t: { after(fn: () => void): void }, w: World, id: string): Promise<() => void> {
  const release = join(w.dir, `release-${id}`);
  const child = spawn(process.execPath, ["--import", TSX, HOLDER, w.home, id, "until", release], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill("SIGKILL"));
  let out = "";
  await new Promise<void>((ready, failed) => {
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes("holding\n")) ready();
    });
    child.on("close", (code) => failed(new Error(`The lock holder ended with code ${code} before it took the lock.`)));
  });
  return () => writeFileSync(release, "");
}
