// A world for the tests of runs: a git project, a sous home whose programs are the fakes in
// test/fakes, and the fakes' rules and log. A test makes a world, writes the fakes' rules, starts
// runs through the engine's run functions, and reads the fakes' log and the run's files. Each run's
// worker is a real process.
//
// The world lives in a new folder inside HOME, which test/with-temp-home.mjs points at a temp
// folder. It sets FAKE_LOG and FAKE_RULES in this process's environment, so each worker it starts,
// and each program the worker starts, finds them. Every rule lists its `calls`, so each test says
// how its turn ends, though a fake turn with no calls on sous's server calls handoff by itself with
// its text. `calls: []` is a silent turn.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { stopDispatch } from "../../src/dispatch.js";
import { homePaths, type HomePaths } from "../../src/home.js";
import { listRuns, readRecord, runPaths, type RunPaths } from "../../src/store.js";
import type { RunRecord } from "../../src/record.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKES = resolve(HERE, "../../../../test/fakes");

/** Variables of the test's own shell that would steer a worker or the fakes away from the world. */
const DROPPED = ["NODE_TEST_CONTEXT", "SOUS_HOME", "SOUS_RUN_ID", "SOUS_ENTRY", "CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_EXECUTABLE", "CODEX_PATH", "FAKE_VERSION", "FAKE_PERSON", "FAKE_PERSON_WAIT", "NODE_OPTIONS"];

/** A tool call of a fake turn. */
export interface FakeCallRule {
  tool: string;
  args: Record<string, unknown>;
  server?: string;
}

/** One rule of the fakes. test/fakes/lib.mjs lists every field. `calls` is required here. */
export interface FakeRule {
  match?: string;
  program?: "claude" | "codex";
  calls: FakeCallRule[];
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
  resume?: boolean;
  /** Every text of the user message, joined with a newline. */
  prompt?: string;
  /** The texts one by one, when there are more than one. The last is the step's prompt. */
  texts?: string[];
  calls?: FakeCall[];
  /** The session's system text, whichever program. The helper adds it. */
  system?: string | null;
  [field: string]: unknown;
}

export interface World {
  /** The world's folder. */
  dir: string;
  /** The git project the runs start in, with one commit. */
  projectDir: string;
  /** The sous home. */
  home: HomePaths;
  /** Replaces the fakes' rules. A fake reads them on each request. A rule without `calls` throws. */
  rules(rules: FakeRule[]): void;
  /** Every line of the fakes' log so far, oldest first. */
  log(): FakeLine[];
  /** The turns' lines only: the lines with a prompt. */
  turns(): FakeLine[];
  /** The paths of run `id`. */
  run(id: string): RunPaths;
  /** The record of run `id`. */
  record(id: string): RunRecord;
  /** Waits until `check` gives true, polling, or fails after `timeoutMs`. */
  until(what: string, check: () => boolean, timeoutMs?: number): Promise<void>;
  /** Waits until run `id` is no longer running, and gives its status. A timeout shows the worker's log. */
  settled(id: string, timeoutMs?: number): Promise<RunRecord["status"]>;
  /** Kills each run's worker and its process group. */
  close(): void;
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function checked(rules: FakeRule[]): FakeRule[] {
  for (const rule of rules) {
    if (!Array.isArray(rule.calls)) throw new Error(`The fake rule ${JSON.stringify(rule)} has no calls. Give it calls, or calls: [] for a silent turn.`);
  }
  return rules;
}

/** A new world with these rules. It closes when the test `t` ends. */
export function world(t: { after(fn: () => void): void }, rules: FakeRule[] = []): World {
  const realHome = realpathSync(homedir());
  // A world outside a temp HOME would write into the person's real home folder.
  if (!realHome.startsWith(realpathSync(tmpdir()) + sep)) throw new Error(`HOME is ${realHome}, not a temp folder. Start the test through test/with-temp-home.mjs.`);
  const dir = mkdtempSync(join(realHome, "sous-world-"));
  const home = homePaths(join(dir, "home"));
  mkdirSync(home.home);
  writeFileSync(home.config, JSON.stringify({ claudePath: join(FAKES, "claude"), codexPath: join(FAKES, "codex") }));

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
  for (const name of DROPPED) delete process.env[name];
  process.env.FAKE_LOG = logFile;
  process.env.FAKE_RULES = rulesFile;

  // Each worker starts detached, as the leader of a process group that holds the fakes it starts.
  // The world records each worker's pid at each look, and kills them all when it closes. It stops the
  // home's dispatcher first, so a worker it kills begins no queued run after the world is gone.
  const workers = new Set<number>();
  const seeWorkers = () => {
    for (const record of listRuns(home)) if (record.pid !== undefined && record.pid !== process.pid) workers.add(record.pid);
  };

  const log = (): FakeLine[] =>
    existsSync(logFile)
      ? readFileSync(logFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((text) => {
            const line = JSON.parse(text) as FakeLine;
            const system = line.program === "claude" ? line.appendSystemPrompt : line.developerInstructions;
            return system === undefined ? line : { ...line, system: system as string | null };
          })
      : [];

  const close = () => {
    stopDispatch(home);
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
    rules: (next) => writeFileSync(rulesFile, JSON.stringify(checked(next))),
    log,
    turns: () => log().filter((line) => typeof line.prompt === "string"),
    run: (id) => runPaths(home, id),
    record(id) {
      const record = readRecord(runPaths(home, id));
      if (!record) throw new Error(`There is no run ${id}.`);
      return record;
    },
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
    async settled(id, timeoutMs) {
      try {
        await this.until(`run ${id} to stop running`, () => this.record(id).status !== "running", timeoutMs);
      } catch (error) {
        const file = runPaths(home, id).workerLog;
        const said = existsSync(file) ? readFileSync(file, "utf8") : "";
        throw new Error(`${(error as Error).message} The worker's log:\n${said}\nThe record: ${JSON.stringify(this.record(id))}`);
      }
      return this.record(id).status;
    },
    close,
  };
}

/** Runs `start` with these variables set in this process's environment, so the worker it starts gets them. */
export function withEnv<T>(vars: Record<string, string>, start: () => T): T {
  const before = Object.fromEntries(Object.keys(vars).map((name) => [name, process.env[name]]));
  Object.assign(process.env, vars);
  try {
    return start();
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

/** A handoff call for a fake rule. */
export function handoff(message: string, to?: string): FakeCallRule {
  return { tool: "handoff", args: to === undefined ? { message } : { to, message } };
}

/**
 * A Bash call of a fake turn that saves `content` as `file` in the output folder of `entry`,
 * .sous/out/<run>/<entry>/ from the session's folder, with the run's id from SOUS_RUN_ID (7.2).
 */
export function save(entry: string, file: string, content: string): FakeCallRule {
  const path = `".sous/out/$SOUS_RUN_ID/${entry.replaceAll("/", "_")}/${file}"`;
  const text = `'${content.replaceAll("'", "'\\''")}'`;
  return { tool: "Bash", args: { command: `mkdir -p "$(dirname ${path})" && printf '%s' ${text} > ${path}` } };
}

/** An ask call for a fake rule. */
export const ask = (question: string): FakeCallRule => ({ tool: "ask", args: { question } });

/** The text a turn's prompt ends with: the last text when the turn has a note, else the prompt. */
export const promptOf = (line: FakeLine): string => line.texts?.at(-1) ?? line.prompt!;

/** A shell command that waits until the file `name` is in the world's folder, so a turn that runs it waits there. */
export const waitFor = (w: World, name: string): string => `while [ ! -f '${join(w.dir, name)}' ]; do sleep 0.1; done`;

/** Makes the file `name` in the world's folder, which a hold or waitFor waits for. */
export const release = (w: World, name: string): void => writeFileSync(join(w.dir, name), "");

/** The texts of the steers the fakes logged in `state`, oldest first. */
export const steers = (w: World, state: "queued" | "read"): string[] =>
  w.log().flatMap((line) => (line.steer !== undefined && line.state === state ? [(line.steer as { text: string }).text] : []));

/** The replies of a turn's calls, as [accepted, text]. */
export const repliesOf = (calls: FakeCall[] | undefined): Array<[boolean, string | undefined]> => (calls ?? []).map((call) => [call.reply?.isError !== true, call.reply?.text]);
