// A world for the tests of sous2: a git project, a sous home whose programs are the fakes in
// test/fakes, the fakes' rules and log, and a user folder that is the HOME of each command. A test
// runs sous2 from its source through tsx, as a person runs the command, and reads what it printed,
// its exit code and the run's files. The first command starts a server in the background, and each
// run's worker is a real process. The world kills them all when the test ends.
//
// The world lives in a new folder inside HOME, which test/with-temp-home.mjs points at a temp
// folder. Each world's server listens on a free port of its own, set in its config.json. Every rule
// lists its `calls`, since a fake turn with no calls on sous's server calls a tool named report by
// itself. `calls: []` is a silent turn.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, type Client } from "@sous-run/sdk/node";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKES = resolve(HERE, "../../../../test/fakes");
const BIN = resolve(HERE, "../../src/cli.ts");
/** tsx's loader, by its full URL, since the project folder sous2 runs in cannot resolve it. */
const TSX = import.meta.resolve("tsx");
/** The words that run sous2 from its source. */
export const SOUS2 = [process.execPath, "--import", TSX, BIN];

/** Variables of the test's own shell that would steer sous2, a worker or the fakes away from the world. */
const DROPPED = ["NODE_TEST_CONTEXT", "SOUS_HOME", "SOUS_BIN", "SOUS_RUN_ID", "SOUS_ENTRY", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION", "FAKE_PERSON", "FAKE_PERSON_WAIT", "NODE_OPTIONS"];

/** A tool call of a fake turn. */
export interface FakeCallRule {
  tool: string;
  args: Record<string, unknown>;
}

/** One rule of the fakes. test/fakes/lib.mjs lists every field. `calls` is required here. */
export interface FakeRule {
  match?: string;
  calls: FakeCallRule[];
  [field: string]: unknown;
}

/** One line of the fakes' log. A turn's line has a prompt. */
export interface FakeLine {
  program: "claude" | "codex";
  pid?: number;
  prompt?: string;
  texts?: string[];
  byHand?: boolean;
  [field: string]: unknown;
}

/** What a sous2 command did. */
export interface Result {
  code: number;
  out: string;
  err: string;
}

/** What a command may change: more variables, its folder, and what it reads on stdin. */
export interface CallOptions {
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
}

export interface World {
  /** The world's folder. */
  dir: string;
  /** The git project each command runs in, with one commit. */
  projectDir: string;
  /** The sous home, SOUS_HOME of each command. */
  home: string;
  /** The HOME of each command, where the skill goes. */
  user: string;
  /** The variables each command gets. */
  env: NodeJS.ProcessEnv;
  /** Runs sous2 with these words in the project and gives what it did. */
  sous(...args: string[]): Promise<Result>;
  /** Runs sous2 with more variables or in another folder. */
  sousWith(options: CallOptions, ...args: string[]): Promise<Result>;
  /** Starts sous2 with these words, with its stdio as pipes. The world kills it when it closes. */
  start(options: CallOptions, ...args: string[]): ChildProcess;
  /** Replaces the fakes' rules. A rule without `calls` throws. */
  rules(rules: FakeRule[]): void;
  /** Writes a file of the project. */
  write(path: string, text: string): void;
  /** Every line of the fakes' log so far, oldest first. */
  log(): FakeLine[];
  /** The turns' lines only: the lines with a prompt. */
  turns(): FakeLine[];
  /** The folder of run `id`. */
  runDir(id: string): string;
  /** The record of run `id`, run.json. */
  record(id: string): Record<string, unknown>;
  /** server.json of the home, or undefined. */
  server(): { pid: number; url: string; token: string; version: string } | undefined;
  /** A client of the world's server, which must run. */
  client(): Client;
  /** Waits until `check` gives true, polling, or fails after `timeoutMs`. */
  until(what: string, check: () => boolean | Promise<boolean>, timeoutMs?: number): Promise<void>;
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A free port of this machine. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

function checked(rules: FakeRule[]): FakeRule[] {
  for (const rule of rules) {
    if (!Array.isArray(rule.calls)) throw new Error(`The fake rule ${JSON.stringify(rule)} has no calls. Give it calls, or calls: [] for a silent turn.`);
  }
  return rules;
}

const readJson = <T>(file: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
};

/** Kills a process and its group, when they live. */
function kill(pid: number): void {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // The process or its group has ended already.
    }
  }
}

/** A new world with these rules. It closes when the test `t` ends. */
export async function world(t: { after(fn: () => void): void }, rules: FakeRule[] = []): Promise<World> {
  const realHome = realpathSync(homedir());
  // A world outside a temp HOME would write into the person's real home folder.
  if (!realHome.startsWith(realpathSync(tmpdir()) + sep)) throw new Error(`HOME is ${realHome}, not a temp folder. Start the test through test/with-temp-home.mjs.`);
  const dir = mkdtempSync(join(realHome, "sous2-world-"));
  const home = join(dir, "home");
  mkdirSync(home);
  writeFileSync(join(home, "config.json"), JSON.stringify({ claudePath: join(FAKES, "claude"), codexPath: join(FAKES, "codex"), port: await freePort() }));
  const user = join(dir, "user");
  mkdirSync(user);

  const projectDir = join(dir, "project");
  mkdirSync(projectDir);
  git(projectDir, "init", "--quiet", "--initial-branch=main");
  git(projectDir, "config", "user.name", "Test");
  git(projectDir, "config", "user.email", "test@example.com");
  writeFileSync(join(projectDir, "README.md"), "A test project.\n");
  git(projectDir, "add", "README.md");
  git(projectDir, "commit", "--quiet", "-m", "First commit");
  writeFileSync(join(projectDir, ".git", "info", "exclude"), ".sous/\n.claude/\n.codex/\n");

  const logFile = join(dir, "fake.log");
  const rulesFile = join(dir, "rules.json");
  writeFileSync(rulesFile, JSON.stringify(checked(rules)));
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of DROPPED) delete env[name];
  Object.assign(env, {
    HOME: user,
    CLAUDE_CONFIG_DIR: join(user, ".claude"),
    CODEX_HOME: join(user, ".codex"),
    SOUS_HOME: home,
    FAKE_LOG: logFile,
    FAKE_RULES: rulesFile,
    SOUS_JOIN_LOG: join(dir, "join.log"),
    SOUS_NOTIFY_LOG: join(dir, "notify.log"),
  });

  // The world remembers each process that may outlive a command: the commands it started, each
  // server of server.json, and each run's worker, which leads a process group with its fakes.
  const running = new Set<ChildProcess>();
  const pids = new Set<number>();
  const look = () => {
    const server = readJson<{ pid: number }>(join(home, "server.json"));
    if (server) pids.add(server.pid);
    const runs = join(home, "runs");
    if (!existsSync(runs)) return;
    for (const id of readdirSync(runs)) {
      const pid = readJson<{ pid?: number }>(join(runs, id, "run.json"))?.pid;
      if (pid !== undefined && pid !== process.pid) pids.add(pid);
    }
  };

  const start = (options: CallOptions, ...args: string[]) => {
    const child = spawn(SOUS2[0]!, [...SOUS2.slice(1), ...args], { cwd: options.cwd ?? projectDir, env: { ...env, ...options.env }, stdio: ["pipe", "pipe", "pipe"] });
    running.add(child);
    child.on("close", () => {
      running.delete(child);
      look();
    });
    return child;
  };

  const sousWith = (options: CallOptions, ...args: string[]) => {
    const child = start(options, ...args);
    child.stdin!.end();
    let out = "";
    let err = "";
    child.stdout!.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    const timeoutMs = options.timeoutMs ?? 60_000;
    return new Promise<Result>((done, fail) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        fail(new Error(`sous2 ${args.join(" ")} ran past ${timeoutMs} ms.\nstdout:\n${out}\nstderr:\n${err}`));
      }, timeoutMs);
      child.on("error", fail);
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        done({ code: code ?? (signal ? 128 : 1), out, err });
      });
    });
  };

  const log = (): FakeLine[] =>
    existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((text) => JSON.parse(text) as FakeLine)
      : [];

  const server = () => readJson<{ pid: number; url: string; token: string; version: string }>(join(home, "server.json"));

  t.after(() => {
    for (const child of running) child.kill("SIGKILL");
    look();
    for (const pid of pids) kill(pid);
  });

  return {
    dir,
    projectDir,
    home,
    user,
    env,
    sous: (...args) => sousWith({}, ...args),
    sousWith,
    start,
    rules: (next) => writeFileSync(rulesFile, JSON.stringify(checked(next))),
    write(path, text) {
      const file = join(projectDir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
    log,
    turns: () => log().filter((line) => typeof line.prompt === "string"),
    runDir: (id) => join(home, "runs", id),
    record(id) {
      const record = readJson<Record<string, unknown>>(join(home, "runs", id, "run.json"));
      if (!record) throw new Error(`There is no run ${id}.`);
      return record;
    },
    server,
    client() {
      const found = server();
      if (!found) throw new Error(`No server runs for ${home}.`);
      return createClient({ url: found.url, token: found.token });
    },
    async until(what, check, timeoutMs = 30_000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        const met = await check();
        look();
        if (met) return;
        if (Date.now() > end) throw new Error(`Waited ${timeoutMs} ms for ${what}.`);
        await new Promise((r) => setTimeout(r, 50));
      }
    },
  };
}

/** A handoff call for a fake rule. */
export function handoff(message: string, to?: string): FakeCallRule {
  return { tool: "handoff", args: to === undefined ? { message } : { to, message } };
}

/**
 * A Bash call of a fake turn that saves `content` as `file` in the output folder of `entry`,
 * .sous/out/<run>/<entry>/ from the session's folder, with the run's id from SOUS_RUN_ID.
 */
export function save(entry: string, file: string, content: string): FakeCallRule {
  const path = `".sous/out/$SOUS_RUN_ID/${entry.replaceAll("/", "_")}/${file}"`;
  const text = `'${content.replaceAll("'", "'\\''")}'`;
  return { tool: "Bash", args: { command: `mkdir -p "$(dirname ${path})" && printf '%s' ${text} > ${path}` } };
}

/** An ask call for a fake rule. */
export const ask = (question: string): FakeCallRule => ({ tool: "ask", args: { question } });

/** The run id a `sous2 run` printed. */
export function idOf(result: Result): string {
  const id = result.out.trim().split("\n")[0]!;
  if (!/^[\w-]+$/.test(id)) throw new Error(`sous2 run printed no id.\nstdout:\n${result.out}\nstderr:\n${result.err}`);
  return id;
}

/** The words of a workflow file, for the tests that need one. */
export const GREET = "inputs:\n  who: { type: string, required: true }\nsteps:\n  - id: greet\n    prompt: Greet {{who}}.\n";
