// The sous2 command. Each command reads and writes the run's files in the home. Only the worker
// runs agents.

import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { resolveAgent } from "./agents.js";
import { ensureHome, homePaths, VERSION, type HomePaths } from "./home.js";
import { makePlace } from "./place.js";
import { listLine, logEntries, question, shownStatus, statusJson, statusText, threadLine, type Shown } from "./show.js";
import { appendMessage, createRun, listRuns, newRunId, readRecord, readThread, runPaths, updateRecord, type ResolvedAgent, type RunPaths, type RunRecord } from "./store.js";
import { runWorker } from "./worker.js";
import { bindInputs, findWorkflow, parseWorkflow, PERSON, promptTeam, teamOfNames, type Team } from "./workflow.js";

const HELP = `sous2 runs a team of agent sessions that hand work to each other, in the background.

  sous2 run "<prompt>"                 one session, named agent, that hands to done
  sous2 run --team a,b "<prompt>"      a chain: a hands to b, and the last hands to done
  sous2 run <workflow> [--input value] .sous/workflows/<name>.md, then ~/.sous2/workflows
      --wait    follow the run and print its result, with wait's exit codes
      --json    print { id } as JSON, or with --wait { id, status, result, reason }
  sous2 wait <run> [--timeout N] [--json]   wait for the run to end, N seconds at most
  sous2 status [run] [--json]          every run, or one run and its thread
  sous2 log <run> [-f]                 the messages in full, -f follows the run
  sous2 stop <run>                     stop the run, and keep its folder and sessions
  sous2 check <workflow> [--input value]   name the problems of a workflow file
  sous2 version                        print the version
  sous2 help                           print this help

Agents hand work on with the tool handoff(to, message). A member's agent file is
.claude/agents/<name>.md, ~/.claude/agents/<name>.md or .codex/agents/<name>.toml.
The run works in a new git worktree, ~/.sous2/worktrees/<run>, on branch sous2/<run>.

Exit codes of wait and run --wait: 0 done, 1 failed, 2 wrong call or unknown run,
3 waits for the person, 4 stopped, 5 --timeout passed. check exits 1 on a problem.`;

/** A wrong call: exit 2 with the reason. */
class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
class Problem extends Error {}

interface Parsed {
  positionals: string[];
  flags: Record<string, string | true>;
  /** Unknown --name value pairs, when the command takes inputs. */
  inputs: Record<string, string>;
}

/** Splits the args by `known`, where true marks a flag that takes a value. Other flags are inputs when `inputs` is set, else a wrong call. */
function parseArgs(args: string[], known: Record<string, boolean>, inputs = false): Parsed {
  const parsed: Parsed = { positionals: [], flags: {}, inputs: {} };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    const flag = /^--?([A-Za-z0-9][A-Za-z0-9_-]*)(?:=([\s\S]*))?$/.exec(arg);
    if (!flag || arg === "-") {
      parsed.positionals.push(arg);
      continue;
    }
    const [, name, inline] = flag as unknown as [string, string, string | undefined];
    const takes = known[name];
    const value = () => {
      if (inline !== undefined) return inline;
      const next = args[++at];
      if (next === undefined) throw new Usage(`${arg} needs a value.`);
      return next;
    };
    if (takes === true) parsed.flags[name] = value();
    else if (takes === false) parsed.flags[name] = true;
    else if (inputs && arg.startsWith("--")) parsed.inputs[name] = value();
    else throw new Usage(`Unknown flag ${arg}. See sous2 help.`);
  }
  return parsed;
}

function oneRun(home: HomePaths, positionals: string[], command: string): RunPaths {
  if (positionals.length !== 1) throw new Usage(`sous2 ${command} takes one run id.`);
  const run = runPaths(home, positionals[0]!);
  if (!readRecord(run)) throw new Usage(`There is no run ${positionals[0]}. sous2 status lists the runs.`);
  return run;
}

/** The workflow a name stands for, with its inputs bound, or the problems that keep it from running. */
function loadWorkflow(home: HomePaths, name: string, given: Record<string, string>, cwd: string) {
  const file = findWorkflow(name, cwd, home.workflows);
  if (!file) return undefined;
  const parsed = parseWorkflow(readFileSync(file, "utf8"), file);
  const bound = bindInputs({ name: parsed.workflow?.name ?? name, inputs: parsed.inputs, brief: parsed.workflow?.brief ?? "" }, given);
  return { file, workflow: parsed.workflow, problems: [...parsed.problems, ...bound.problems], brief: bound.brief, inputs: bound.inputs };
}

function check(home: HomePaths, args: string[], cwd: string, out: (text: string) => void): number {
  const parsed = parseArgs(args, {}, true);
  if (parsed.positionals.length !== 1) throw new Usage("sous2 check takes one workflow: a name or a path to a .md file.");
  const loaded = loadWorkflow(home, parsed.positionals[0]!, parsed.inputs, cwd);
  if (!loaded) throw new Usage(`There is no workflow ${parsed.positionals[0]} in .sous/workflows or ${home.workflows}.`);
  if (loaded.problems.length === 0) {
    out(`${loaded.file} is fine.`);
    return 0;
  }
  out(`${loaded.file} has ${loaded.problems.length === 1 ? "a problem" : `${loaded.problems.length} problems`}:`);
  for (const problem of loaded.problems) out(`- ${problem}`);
  return 1;
}

/** Makes the run's record, its first message and its place, and starts its worker. */
function startRun(home: HomePaths, args: string[], cwd: string): RunPaths {
  const parsed = parseArgs(args, { wait: false, json: false, team: true }, true);
  let team: Team;
  let brief: string;
  let place: "worktree" | "folder" = "worktree";
  let workflow: RunRecord["workflow"];
  let inputs: Record<string, string> = {};
  const loaded = typeof parsed.flags.team === "string" || !parsed.positionals[0] ? undefined : loadWorkflow(home, parsed.positionals[0], parsed.inputs, cwd);
  if (loaded) {
    if (parsed.positionals.length > 1) throw new Usage(`A workflow takes its inputs as --name value, not as more words: ${parsed.positionals.slice(1).join(" ")}`);
    if (loaded.problems.length || !loaded.workflow) throw new Problem(`${loaded.file}:\n${loaded.problems.map((p) => `- ${p}`).join("\n")}`);
    ({ team, place } = loaded.workflow);
    ({ brief, inputs } = loaded);
    workflow = { name: loaded.workflow.name, file: loaded.file };
  } else {
    brief = parsed.positionals.join(" ").trim();
    if (!brief) throw new Usage("sous2 run needs a prompt or a workflow. See sous2 help.");
    const given = Object.keys(parsed.inputs);
    if (given.length) throw new Usage(`Unknown flag --${given[0]}. Inputs go with a workflow, and no workflow is named ${parsed.positionals[0]}.`);
    if (typeof parsed.flags.team === "string") {
      const made = teamOfNames(parsed.flags.team.split(",").map((name) => name.trim()).filter(Boolean));
      if (!made.team) throw new Usage(made.problems.join("\n"));
      team = made.team;
    } else team = promptTeam();
  }
  const agents: Record<string, ResolvedAgent> = {};
  for (const [name, member] of Object.entries(team.members)) agents[name] = resolveAgent(member.agent ?? name, cwd);

  ensureHome(home);
  const id = newRunId();
  const run = runPaths(home, id);
  const made = makePlace(id, cwd, home.worktrees, place);
  const record: RunRecord = { id, status: "running", createdAt: new Date().toISOString(), projectDir: cwd, folder: made.folder, place: made.place, inputs, brief, team, agents };
  if (made.branch) record.branch = made.branch;
  if (workflow) record.workflow = workflow;
  createRun(run, record);
  appendMessage(run, PERSON, team.start, brief);

  const log = openSync(run.workerLog, "a");
  const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "_worker", id], { cwd, detached: true, stdio: ["ignore", log, log] });
  closeSync(log);
  updateRecord(run, (r) => (r.pid ??= child.pid));
  child.unref();
  return run;
}

const EXIT: Record<Shown, number> = { done: 0, failed: 1, interrupted: 1, running: 5, waiting: 3, stopped: 4 };

/** Waits until the run is no longer running, or the timeout passes. Each new thread line goes to `each`. */
async function follow(run: RunPaths, timeoutMs: number | undefined, each?: (line: string) => void): Promise<Shown> {
  const end = timeoutMs === undefined ? Infinity : Date.now() + timeoutMs;
  let shown = 0;
  for (;;) {
    const status = shownStatus(readRecord(run)!);
    const thread = readThread(run);
    for (const item of thread.slice(shown)) each?.(threadLine(item));
    shown = thread.length;
    if (status !== "running" || Date.now() >= end) return status;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Prints how the run ended and gives wait's exit code. */
function ending(run: RunPaths, status: Shown, json: boolean, io: Io): number {
  const record = readRecord(run)!;
  const asks = status === "waiting" ? question(run) : undefined;
  if (json) {
    io.out(JSON.stringify({ id: record.id, status, ...(record.result !== undefined ? { result: record.result } : {}), ...(record.reason !== undefined ? { reason: record.reason } : {}), ...(asks !== undefined ? { question: asks } : {}) }));
  } else if (status === "done") io.out(record.result ?? "");
  else if (status === "waiting") io.out(asks ?? "");
  else if (status === "running") io.err(`Run ${record.id} still runs. The timeout passed.`);
  else if (status === "interrupted") io.err(`Run ${record.id} was interrupted: its worker ended without writing how the run ended. See ${run.workerLog}.`);
  else io.err(`Run ${record.id} ${status}: ${record.reason ?? ""}`);
  return EXIT[status];
}

async function stopRun(run: RunPaths): Promise<void> {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  if (status === "waiting") {
    updateRecord(run, (r) => Object.assign(r, { status: "stopped", endedAt: new Date().toISOString(), reason: "Stopped while it waited for the person." }));
    return;
  }
  if (status !== "running" || record.pid === undefined) return;
  const signal = (target: number, name: NodeJS.Signals) => {
    try {
      process.kill(target, name);
    } catch {
      // It has ended.
    }
  };
  signal(record.pid, "SIGTERM");
  const end = Date.now() + 10_000;
  while (shownStatus(readRecord(run)!) === "running" && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 100));
  if (shownStatus(readRecord(run)!) !== "running") return;
  signal(-record.pid, "SIGKILL");
  signal(record.pid, "SIGKILL");
  updateRecord(run, (r) => Object.assign(r, { status: "stopped", endedAt: new Date().toISOString(), reason: "Stopped by sous2 stop, which killed the worker after 10 seconds." }));
}

interface Io {
  out(text: string): void;
  err(text: string): void;
}

async function command(name: string, args: string[], home: HomePaths, io: Io): Promise<number> {
  const cwd = process.cwd();
  switch (name) {
    case "run": {
      const run = startRun(home, args, cwd);
      const parsed = parseArgs(args, { wait: false, json: false, team: true }, true);
      if (!parsed.flags.wait) {
        io.out(parsed.flags.json ? JSON.stringify({ id: run.id }) : run.id);
        return 0;
      }
      io.err(`run ${run.id}`);
      return ending(run, await follow(run, undefined, io.err), parsed.flags.json === true, io);
    }
    case "wait": {
      const parsed = parseArgs(args, { timeout: true, json: false });
      const run = oneRun(home, parsed.positionals, "wait");
      const seconds = parsed.flags.timeout === undefined ? undefined : Number(parsed.flags.timeout);
      if (seconds !== undefined && !(seconds >= 0)) throw new Usage("--timeout takes a number of seconds.");
      return ending(run, await follow(run, seconds === undefined ? undefined : seconds * 1000), parsed.flags.json === true, io);
    }
    case "status": {
      const parsed = parseArgs(args, { json: false });
      if (parsed.positionals.length === 0) {
        const runs = listRuns(home).map((id) => runPaths(home, id));
        if (parsed.flags.json) io.out(JSON.stringify(runs.map(statusJson), null, 2));
        else io.out(runs.length ? runs.map(listLine).join("\n") : "No runs yet. Start one with sous2 run.");
        return 0;
      }
      const run = oneRun(home, parsed.positionals, "status");
      io.out(parsed.flags.json ? JSON.stringify(statusJson(run), null, 2) : statusText(run));
      return 0;
    }
    case "log": {
      const parsed = parseArgs(args, { f: false, follow: false });
      const run = oneRun(home, parsed.positionals, "log");
      let { text, count } = logEntries(run);
      if (text) io.out(text);
      if (!parsed.flags.f && !parsed.flags.follow) return 0;
      await follow(run, undefined, () => {
        ({ text, count } = logEntries(run, count));
        if (text) io.out(text);
      });
      return 0;
    }
    case "stop": {
      const run = oneRun(home, parseArgs(args, {}).positionals, "stop");
      await stopRun(run);
      io.out(`Run ${run.id} is ${shownStatus(readRecord(run)!)}.`);
      return 0;
    }
    case "check":
      return check(home, args, cwd, io.out);
    case "version":
      io.out(VERSION);
      return 0;
    case "help":
    case "--help":
    case "-h":
      io.out(HELP);
      return 0;
    case "_worker":
      await runWorker(home, oneRun(home, args, "_worker").id);
      return 0;
    default:
      throw new Usage(`Unknown command ${name}. See sous2 help.`);
  }
}

/** Runs one sous2 command and gives its exit code. */
export async function main(argv: string[]): Promise<number> {
  const io: Io = { out: (text) => process.stdout.write(`${text}\n`), err: (text) => process.stderr.write(`${text}\n`) };
  const [name = "help", ...args] = argv;
  try {
    return await command(name, args, homePaths(), io);
  } catch (error) {
    io.err(`sous2: ${error instanceof Error ? error.message : String(error)}`);
    return error instanceof Usage ? 2 : 1;
  }
}
