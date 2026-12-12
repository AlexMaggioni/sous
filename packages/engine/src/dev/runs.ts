// The dev command's commands for runs (design 10.1 and 14): `run` of a workflow, a prompt or a
// plan file, `status`, `wait`, `tell`, `approve`, `stop`, `resume`, `discard` and `log`, with the
// syntax and the exit codes of the CLI to come, and `version`. Each parses its words, calls the
// engine's run functions and prints what they give, as JSON under --json. A plan file, a plan in
// JSON, is how a test starts a run that no workflow gives.

import { resolve } from "node:path";
import type { RunView, ShownStatus, Waits, WaitResult } from "@sous-run/sdk";
import { approveRun, entryPath, resumeRun, stopRun, tellRun } from "../control.js";
import { readEntry, readTranscript } from "../entries.js";
import { Problem, Usage } from "../errors.js";
import { readEvents } from "../events.js";
import { homePaths, VERSION, type HomePaths } from "../home.js";
import type { Plan } from "../plan.js";
import { findWorkflow, isFile, isPath } from "../project.js";
import { resolveOverseerAlone, resolvePlan } from "../resolve.js";
import { discardRun, shownStatus, startRun, type Launch } from "../runs.js";
import { isRunId, readJson, readRecord, readState, runPaths, withRun } from "../store.js";
import { runRows, runView } from "../views.js";
import { noArguments, offersOf, type Command } from "./command.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { keptEnv } from "../home.js";
import { lockFile } from "../lock.js";
import { entryDir, recordEndedWith } from "../entries.js";
import { readArtifact, runArtifacts } from "../artifacts.js";
import { frameOf, sessionKey } from "../state.js";
import { copyInto, notesPath } from "../place.js";
import { holdEntry, recordOf, releaseHold } from "../control.js";

/** The options a command knows: true for one that takes a value, "many" for one that takes a value and may come more than once. */
type Known = Record<string, boolean | "many">;

/** A command's words, split into its positionals and its options. */
interface Parsed {
  positionals: string[];
  options: Record<string, string | true>;
  /** The values of each option that may come more than once, in order. */
  lists: Record<string, string[]>;
  /** The options the command does not know, when it takes them as a workflow's inputs: each --name with its value, in order. */
  others: Array<{ flag: string; name: string; value?: string }>;
}

/**
 * Splits `args` by the options `known`. An option it does not know is a wrong call, unless
 * `others` takes it as --name value or --name=value. After `--`, every word is a positional.
 */
function parse(args: string[], known: Known, others = false): Parsed {
  const parsed: Parsed = { positionals: [], options: {}, lists: {}, others: [] };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    if (arg === "--") {
      parsed.positionals.push(...args.slice(at + 1));
      break;
    }
    const option = /^--?([A-Za-z][A-Za-z-]*)(?:=([\s\S]*))?$/.exec(arg);
    if (!option) {
      parsed.positionals.push(arg);
      continue;
    }
    const [, name, inline] = option as unknown as [string, string, string | undefined];
    if (!Object.hasOwn(known, name)) {
      const input = /^--([^=]+)/.exec(arg);
      if (!others || !input) throw new Usage(`Unknown option ${arg}.`);
      const value = inline ?? args[++at];
      parsed.others.push({ flag: `--${input[1]!}`, name: input[1]!, ...(value !== undefined ? { value } : {}) });
      continue;
    }
    if (!known[name]) {
      if (inline !== undefined) throw new Usage(`${arg.slice(0, arg.indexOf("="))} takes no value.`);
      parsed.options[name] = true;
      continue;
    }
    const value = inline ?? args[++at];
    if (value === undefined) throw new Usage(`${arg} needs a value.`);
    if (known[name] === "many") (parsed.lists[name] ??= []).push(value);
    else parsed.options[name] = value;
  }
  return parsed;
}

/** The value of a known option that takes one. */
const valueOf = (parsed: Parsed, name: string): string | undefined => parsed.options[name] as string | undefined;

/** The run id of a command that takes one run, or a wrong call. An id with a character outside letters, digits and dashes names no run (decision 78). */
function oneRun(home: HomePaths, positionals: string[], command: string): string {
  if (positionals.length !== 1) throw new Usage(`${command} takes one run id.`);
  const id = positionals[0]!;
  if (!isRunId(id) || !readRecord(runPaths(home, id))) throw new Usage(`There is no run ${id}. sous status lists the runs.`);
  return id;
}

/** The --timeout in milliseconds, or undefined for none. */
function timeoutOf(parsed: Parsed): number | undefined {
  const value = valueOf(parsed, "timeout");
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (value.trim() === "" || !(seconds >= 0)) throw new Usage("--timeout takes a number of seconds.");
  return seconds * 1000;
}

const out = (text: string): void => void process.stdout.write(`${text}\n`);
const err = (text: string): void => void process.stderr.write(`${text}\n`);
const json = (value: unknown): void => out(JSON.stringify(value, null, 2));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The exit code of a wait, by the run's status when it returned. `running` is a wait whose timeout passed. */
const EXIT: Record<ShownStatus, number> = { done: 0, failed: 1, interrupted: 1, waiting: 3, stopped: 4, running: 5, blocked: 6 };

/** The status a list shows, read once more under the run's lock for a run that shows interrupted, since a resume may be starting its worker. */
function settledStatus(home: HomePaths, id: string): ShownStatus {
  const run = runPaths(home, id);
  const record = readRecord(run);
  if (!record) throw new Problem(`Run ${id} is gone.`);
  const status = shownStatus(record);
  if (status !== "interrupted") return status;
  const again = withRun(run, () => readRecord(run));
  if (!again) throw new Problem(`Run ${id} is gone.`);
  return shownStatus(again);
}

/**
 * Waits until the run no longer runs, or until the timeout passes, then prints how it is and gives
 * the exit code. Under --json it prints the run's id, status, result or reason, what it waits for,
 * its artifacts and its scripts (design 7.5).
 */
async function waitFor(home: HomePaths, id: string, timeoutMs: number | undefined, asJson: boolean): Promise<number> {
  const end = timeoutMs === undefined ? Infinity : Date.now() + timeoutMs;
  while (settledStatus(home, id) === "running" && Date.now() < end) await sleep(200);
  const view = runView(home, id);
  if (asJson) json(waitAnswer(view));
  else if (view.status === "done") out(view.result ?? "");
  else if (view.status === "waiting") out(view.waits.map((wait) => wait.text).join("\n"));
  else if (view.status === "running") err(`Run ${id} still runs. The timeout passed.`);
  else if (view.status === "interrupted") err(`Run ${id} was interrupted: its worker ended without writing how the run ended. See ${runPaths(home, id).workerLog}.`);
  else err(`Run ${id} ${view.status}: ${view.reason ?? ""}`);
  return EXIT[view.status];
}

/** What `wait --json` prints of a run's view. */
const waitAnswer = (view: RunView): WaitResult => ({
  id: view.id,
  status: view.status,
  ...(view.result !== undefined ? { result: view.result } : {}),
  ...(view.reason !== undefined ? { reason: view.reason } : {}),
  waits: view.waits,
  artifacts: view.artifacts,
  scripts: view.scripts,
});

/** The plan in the file `file`, as the dev command takes it until sous reads workflow files. */
function readPlan(file: string): Plan {
  const plan = readJson<Plan>(file);
  if (plan === undefined) throw new Problem(`The plan file ${file} does not exist.`);
  if (typeof plan?.name !== "string" || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    throw new Problem(`The plan file ${file} holds no plan. A plan has a name and at least one step.`);
  }
  return plan;
}

/** The words of `run` with nothing to run. */
const RUN_USAGE = 'run takes a workflow, a plan file or a prompt: run <workflow> [--<input> <value>], run <plan.json> or run "<prompt>".';

/**
 * What `run` starts: a plan file, a workflow by its name or by the path of a file that exists, or
 * a prompt (decision 55). A first word that names no workflow and no file is a prompt, also one
 * with a slash, such as "Fix the login/logout bug".
 */
function runKind(first: string, home: HomePaths): "plan" | "workflow" | "prompt" {
  if (/\.json$/.test(first)) return "plan";
  const cwd = process.cwd();
  if (findWorkflow(first, cwd, home) !== undefined) return "workflow";
  return isPath(first) && isFile(resolve(cwd, first)) ? "workflow" : "prompt";
}

/** The inputs of a workflow from the options `run` does not know, or a wrong call for a run that takes none. */
function inputsOf(parsed: Parsed, kind: ReturnType<typeof runKind>): Record<string, string> {
  const [other] = parsed.others;
  if (kind === "plan" && other) throw new Usage(`Unknown option ${other.flag}.`);
  if (kind === "prompt" && other) throw new Usage(`Unknown option ${other.flag}. Inputs go with a workflow, and no workflow is named ${parsed.positionals[0]!}.`);
  const inputs: Record<string, string> = {};
  for (const { flag, name, value } of parsed.others) {
    if (value === undefined) throw new Usage(`${flag} needs a value.`);
    inputs[name] = value;
  }
  return inputs;
}

/**
 * The plan of what `run` names and what its launch takes from the plan's files. A workflow or a
 * prompt goes through resolvePlan with the inputs, the --set values and the overseer's agent. A
 * plan file is read as it is, and only its overseer's agent is resolved. A problem exits 1.
 */
async function runPlan(parsed: Parsed, home: HomePaths): Promise<{ plan: Plan; launch: Omit<Launch, "project"> }> {
  const [first, ...more] = parsed.positionals as [string, ...string[]];
  const kind = runKind(first, home);
  const inputs = inputsOf(parsed, kind);
  const agent = valueOf(parsed, "agent");
  if (agent !== undefined && kind !== "prompt") throw new Usage("--agent goes with a prompt.");
  if (kind === "workflow" && more.length) throw new Usage(`A workflow takes its inputs as --name value, not as more words: ${more.join(" ")}`);
  if (kind === "plan" && more.length) throw new Usage(`A plan file takes no more words: ${more.join(" ")}`);
  const sets = parsed.lists.set ?? [];
  if (kind === "plan" && sets.length) throw new Usage("--set goes with a workflow or a prompt.");
  const overseerName = valueOf(parsed, "overseer");
  const project = process.cwd();
  const offers = offersOf(home);
  if (kind === "plan") {
    const plan = readPlan(first);
    if (overseerName === undefined) return { plan, launch: {} };
    const { overseer, problems } = await resolveOverseerAlone({ project, home, offers, overseer: overseerName });
    if (overseer === undefined) throw new Problem(problems.join("\n"));
    return { plan, launch: { overseer } };
  }
  const what = kind === "workflow" ? { workflow: first } : { prompt: [first, ...more].join(" "), ...(agent !== undefined ? { agent } : {}) };
  const resolved = await resolvePlan({ ...what, inputs, sets, project, home, offers, ...(overseerName !== undefined ? { overseer: overseerName } : {}) });
  for (const warning of resolved.warnings) err(`warning: ${warning}`);
  if (resolved.plan === undefined) throw new Problem(resolved.problems.join("\n"));
  const { workflow, setup, teardown, overseer } = resolved;
  return {
    plan: resolved.plan,
    launch: {
      inputs: resolved.inputs,
      copy: resolved.copy,
      // A workflow's `place: worktree` is the default, so it leaves startRun to choose: a worktree when the project has a commit.
      ...(resolved.place === "folder" ? { place: "folder" as const } : {}),
      ...(workflow ? { workflow } : {}),
      ...(setup !== undefined ? { setup } : {}),
      ...(teardown !== undefined ? { teardown } : {}),
      ...(overseer ? { overseer } : {}),
    },
  };
}

/** Starts a run of a workflow, a prompt or a plan file, in this folder, and prints its id, or with --wait waits for it. */
const run: Command = async (args) => {
  const known = { wait: false, json: false, "hands-off": false, overseer: true, place: true, "env-file": true, timeout: true, set: "many", agent: true } as const;
  const parsed = parse(args, known, true);
  if (!parsed.positionals.length) throw new Usage(RUN_USAGE);
  const timeout = timeoutOf(parsed);
  if (timeout !== undefined && !parsed.options.wait) throw new Usage("--timeout goes with --wait.");
  const place = valueOf(parsed, "place");
  if (place !== undefined && place !== "worktree" && place !== "folder") throw new Usage("--place takes worktree or folder.");
  const home = homePaths();
  const { plan, launch } = await runPlan(parsed, home);
  const envFile = valueOf(parsed, "env-file");
  const record = startRun(home, plan, {
    ...launch,
    project: process.cwd(),
    ...(place ? { place } : {}),
    ...(parsed.options["hands-off"] ? { handsOff: true } : {}),
    ...(envFile !== undefined ? { envFile } : {}),
  });
  if (!parsed.options.wait) {
    out(parsed.options.json ? JSON.stringify({ id: record.id }) : record.id);
    return 0;
  }
  err(`run ${record.id}`);
  return waitFor(home, record.id, timeout, parsed.options.json === true);
};

/** Waits for a run. Its exit code says why it returned. */
const wait: Command = (args) => {
  const parsed = parse(args, { timeout: true, json: false });
  const home = homePaths();
  const timeout = timeoutOf(parsed);
  return waitFor(home, oneRun(home, parsed.positionals, "wait"), timeout, parsed.options.json === true);
};

/** One line of a step in `status <run>`: its id, its state and its entries. */
function stepLine(step: RunView["frame"]["steps"][number]): string {
  const entries = step.entries.map((entry) => `${entry.path} ${entry.state}`).join(", ");
  return `  ${step.id}  ${step.state}${entries ? `  (${entries})` : ""}`;
}

/** The line of what a run waits for: a question, or an approval with its exits. */
function waitLine(wait: Waits): string {
  if (wait.kind === "question") return `${wait.entry} asks: ${wait.text}`;
  return `${wait.entry} needs approval: ${wait.text} Exits: ${(wait.exits ?? []).map((exit) => exit.name).join(", ")}.`;
}

/** Lists the runs, those that need the person first, or shows one run. */
const status: Command = (args) => {
  const parsed = parse(args, { json: false });
  const home = homePaths();
  if (parsed.positionals.length > 1) throw new Usage("status takes at most one run id.");
  if (parsed.positionals.length === 1) {
    const view = runView(home, oneRun(home, parsed.positionals, "status"));
    if (parsed.options.json) json(view);
    else {
      out(`${view.id}  ${view.status}  ${view.title}`);
      for (const step of view.frame.steps) out(stepLine(step));
      for (const one of view.waits) out(waitLine(one));
      if (view.result !== undefined) out(`Result: ${view.result}`);
      if (view.reason !== undefined) out(`Reason: ${view.reason}`);
    }
    return 0;
  }
  const rows = runRows(home);
  const needs = (row: (typeof rows)[number]) => row.waits.length > 0 || row.status === "blocked";
  const sorted = [...rows.filter(needs), ...rows.filter((row) => !needs(row))];
  if (parsed.options.json) json(sorted);
  else if (!sorted.length) out("No runs yet. Start one with sous run.");
  else {
    for (const row of sorted) {
      out(`${row.id}  ${row.status}  ${row.title}${row.at.length ? `  at ${row.at.join(", ")}` : ""}`);
      for (const one of row.waits) out(`  ${waitLine(one)}`);
    }
  }
  return 0;
};

/** Answers a question or steers a turn: tell <run> [<entry>] "<text>". */
const tell: Command = (args) => {
  const parsed = parse(args, {});
  const home = homePaths();
  const [id, ...rest] = parsed.positionals;
  if (rest.length !== 1 && rest.length !== 2) throw new Usage('tell takes a run, an entry if you name one, and the message: tell <run> [<entry>] "<text>".');
  const text = rest.at(-1)!;
  oneRun(home, [id!], "tell");
  out(tellRun(home, id!, { text, ...(rest.length === 2 ? { entry: rest[0]! } : {}) }));
  return 0;
};

/** Picks an exit of the approval that waits: approve <run> [<entry>] [--exit <name>] [--note "<text>"]. */
const approve: Command = (args) => {
  const parsed = parse(args, { exit: true, note: true });
  const home = homePaths();
  const [id, ...rest] = parsed.positionals;
  if (id === undefined || rest.length > 1) throw new Usage('approve takes a run, and an entry if you name one: approve <run> [<entry>] [--exit <name>] [--note "<text>"].');
  oneRun(home, [id], "approve");
  const exit = valueOf(parsed, "exit");
  const note = valueOf(parsed, "note");
  out(approveRun(home, id, { ...(rest.length ? { entry: rest[0]! } : {}), ...(exit !== undefined ? { exit } : {}), ...(note !== undefined ? { note } : {}) }));
  return 0;
};

/** Stops a run and keeps its sessions. */
const stop: Command = async (args) => {
  const home = homePaths();
  const id = oneRun(home, parse(args, {}).positionals, "stop");
  out(`Run ${id} is ${shownStatus(await stopRun(home, id))}.`);
  return 0;
};

/** Starts a run's worker again after a stop, a failure, a kill or a block, with the model and the effort of --set. */
const resume: Command = async (args) => {
  const parsed = parse(args, { set: "many" });
  const home = homePaths();
  const id = oneRun(home, parsed.positionals, "resume");
  const set = parsed.lists.set ?? [];
  await resumeRun(home, id, set.length ? { set } : {}, offersOf(home));
  out(`Run ${id} goes on.`);
  return 0;
};

/** Deletes a run that does not run, with its worktree and its branch. */
const discard: Command = async (args) => {
  const home = homePaths();
  const id = oneRun(home, parse(args, {}).positionals, "discard");
  out(await discardRun(home, id));
  return 0;
};

/**
 * Prints the run's events, one JSON object per line, or with --entry the lines of one entry's
 * transcript. With -f it goes on printing while the run runs.
 */
const log: Command = async (args) => {
  const parsed = parse(args, { f: false, follow: false, entry: true });
  const home = homePaths();
  const id = oneRun(home, parsed.positionals, "log");
  const run = runPaths(home, id);
  const wanted = valueOf(parsed, "entry");
  const path = wanted === undefined ? undefined : entryPath(readState(run), wanted);
  if (path !== undefined && !readEntry(run, path)) throw new Problem(`Run ${id} has no entry ${path}.`);
  let printed = 0;
  const print = () => {
    const lines = path === undefined ? readEvents(run, printed) : readTranscript(run, path, printed);
    for (const line of lines) out(JSON.stringify(line));
    if (path !== undefined) printed += lines.length;
    else if (lines.length) printed = (lines.at(-1) as { seq: number }).seq;
  };
  print();
  if (!parsed.options.f && !parsed.options.follow) return 0;
  while (settledStatus(home, id) === "running") {
    await sleep(200);
    print();
  }
  print();
  return 0;
};

/** Prints the engine's version. */
const version: Command = (args) => {
  noArguments("version", args);
  out(VERSION);
  return 0;
};

/** The commands of this file, by name. */
export const runs: Record<string, Command> = { run, status, wait, tell, approve, stop, resume, discard, log, version };
