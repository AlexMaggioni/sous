// The dev command's commands for runs (design 10.1 and 14): `run <plan.json>`, `status`, `wait`,
// `tell`, `stop`, `resume`, `discard` and `log`, with the syntax and the exit codes of the CLI to
// come, and `version`. Each parses its words, calls the engine's run functions and prints what they
// give, as JSON under --json. `approve` comes with ticket 4. dev.ts joins this table with the one
// of files.ts, so the two tickets never edit the same file.

import type { RunView, ShownStatus } from "@sous-run/sdk";
import { entryPath, resumeRun, stopRun, tellRun } from "../control.js";
import { readEntry, readTranscript } from "../entries.js";
import { Problem, Usage } from "../errors.js";
import { readEvents } from "../events.js";
import { homePaths, VERSION, type HomePaths } from "../home.js";
import type { Plan, SessionSettings } from "../plan.js";
import { discardRun, shownStatus, startRun } from "../runs.js";
import { readJson, readRecord, readState, runPaths, withRun } from "../store.js";
import { runRows, runView } from "../views.js";
import { noArguments, type Command } from "./command.js";

// Imported for the ticket that calls them first. Until then this import is their importer in the
// source, which the architecture test asks of every exported value (design 13).
import { keptEnv } from "../home.js";
import { lockFile } from "../lock.js";
import { entryDir } from "../entries.js";
import { frameOf, sessionKey } from "../state.js";
import { copyInto, notesPath } from "../place.js";
import { holdEntry, recordOf, releaseHold } from "../control.js";

/** The options a command knows: true for one that takes a value. */
type Known = Record<string, boolean>;

/** A command's words, split into its positionals and its options. */
interface Parsed {
  positionals: string[];
  options: Record<string, string | true>;
}

/** Splits `args` by the options `known`. An option it does not know is a wrong call. After `--`, every word is a positional. */
function parse(args: string[], known: Known): Parsed {
  const parsed: Parsed = { positionals: [], options: {} };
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
    if (!Object.hasOwn(known, name)) throw new Usage(`Unknown option ${arg}.`);
    if (!known[name]) {
      if (inline !== undefined) throw new Usage(`${arg.slice(0, arg.indexOf("="))} takes no value.`);
      parsed.options[name] = true;
      continue;
    }
    const value = inline ?? args[++at];
    if (value === undefined) throw new Usage(`${arg} needs a value.`);
    parsed.options[name] = value;
  }
  return parsed;
}

/** The value of a known option that takes one. */
const valueOf = (parsed: Parsed, name: string): string | undefined => parsed.options[name] as string | undefined;

/** The run id of a command that takes one run, or a wrong call. */
function oneRun(home: HomePaths, positionals: string[], command: string): string {
  if (positionals.length !== 1) throw new Usage(`${command} takes one run id.`);
  const id = positionals[0]!;
  if (!readRecord(runPaths(home, id))) throw new Usage(`There is no run ${id}. sous status lists the runs.`);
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
const waitAnswer = (view: RunView) => ({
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

/** The overseer's settings from --overseer, which names the program its session runs on. */
function overseerOf(value: string | undefined): SessionSettings | undefined {
  if (value === undefined) return undefined;
  if (value !== "claude" && value !== "codex") throw new Usage("--overseer takes claude or codex.");
  return { harness: value, avatar: { shape: "circle", color: "sage" } };
}

/** Starts a run of the plan in a JSON file, in this folder, and prints its id, or with --wait waits for it. */
const run: Command = async (args) => {
  const parsed = parse(args, { wait: false, json: false, "hands-off": false, overseer: true, place: true, "env-file": true, timeout: true });
  if (parsed.positionals.length !== 1) throw new Usage("run takes one plan file: run <plan.json>.");
  const timeout = timeoutOf(parsed);
  if (timeout !== undefined && !parsed.options.wait) throw new Usage("--timeout goes with --wait.");
  const place = valueOf(parsed, "place");
  if (place !== undefined && place !== "worktree" && place !== "folder") throw new Usage("--place takes worktree or folder.");
  const overseer = overseerOf(valueOf(parsed, "overseer"));
  const home = homePaths();
  const plan = readPlan(parsed.positionals[0]!);
  const envFile = valueOf(parsed, "env-file");
  const record = startRun(home, plan, {
    project: process.cwd(),
    ...(place ? { place } : {}),
    ...(parsed.options["hands-off"] ? { handsOff: true } : {}),
    ...(overseer ? { overseer } : {}),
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
      for (const one of view.waits) out(`${one.entry} asks: ${one.text}`);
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
      for (const one of row.waits) out(`  ${one.entry} asks: ${one.text}`);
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

/** Stops a run and keeps its sessions. */
const stop: Command = async (args) => {
  const home = homePaths();
  const id = oneRun(home, parse(args, {}).positionals, "stop");
  out(`Run ${id} is ${shownStatus(await stopRun(home, id))}.`);
  return 0;
};

/** Starts a run's worker again after a stop, a failure, a kill or a block. */
const resume: Command = async (args) => {
  const home = homePaths();
  const id = oneRun(home, parse(args, {}).positionals, "resume");
  await resumeRun(home, id);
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
export const runs: Record<string, Command> = { run, status, wait, tell, stop, resume, discard, log, version };
