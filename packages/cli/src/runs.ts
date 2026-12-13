// The commands that start and read runs: run, wait, status, log and artifacts (design 10.1). Each
// one reads its words, calls the API through the client, and prints the answer, in text or with
// --json as the API gave it. waitFor also serves the MCP server's wait_run.

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { Client } from "@sous-run/sdk/node";
import { SousError } from "@sous-run/sdk/node";
import type { RunView, StartRequest } from "@sous-run/sdk";
import { oneRun, parse, timeoutOf, Usage, valueOf, type Parsed } from "./args.js";
import { client } from "./home.js";
import { err, eventText, json, listed, listText, out, runText, settled, transcriptText, waitOutcome, waitResult } from "./show.js";

/** A command: its words in, its exit code out. */
export type Command = (args: string[]) => Promise<number>;

/** How often a wait or a follow reads the run again, in ms. */
const EVERY_MS = 200;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Reads the run until it no longer runs, until something in it waits for the person, or until the timeout passes, and gives it. */
export async function waitFor(sous: Client, id: string, timeoutMs?: number): Promise<RunView> {
  const end = timeoutMs === undefined ? Infinity : Date.now() + timeoutMs;
  let view = await sous.runs.get(id);
  while (!settled(view) && Date.now() < end) {
    await sleep(Math.min(EVERY_MS, Math.max(0, end - Date.now())));
    view = await sous.runs.get(id);
  }
  return view;
}

/** Waits for a run, prints how it is, and gives the exit code of 10.1. */
async function waitAndPrint(sous: Client, id: string, timeoutMs: number | undefined, asJson: boolean): Promise<number> {
  const view = await waitFor(sous, id, timeoutMs);
  const outcome = waitOutcome(view);
  if (asJson) json(waitResult(view));
  else if (outcome.out !== undefined) out(outcome.out);
  else if (outcome.err !== undefined) err(outcome.err);
  return outcome.code;
}

/** The words of `run` with nothing to run. */
const RUN_USAGE = 'run takes a workflow or a prompt: run <workflow> [--<input> <value>] or run "<prompt>".';

/** A word that could be a workflow's name, as the engine finds workflows by name. */
const NAME = /^[A-Za-z0-9_-]+$/;
/** A word that is a path: it has a slash, or ends in .yaml or .yml. */
const isPath = (word: string) => /[\\/]/.test(word) || /\.ya?ml$/.test(word);

/**
 * Whether the first word of `run` names a workflow (decision 55): a workflow the project or the
 * home has by that name, or a file that exists at that path. Any other first word starts a prompt,
 * also one with a slash in it, such as "Fix the login/logout bug".
 */
async function namesWorkflow(sous: Client, first: string, project: string): Promise<boolean> {
  if (NAME.test(first)) {
    try {
      await sous.catalog.workflow(first, { project });
      return true;
    } catch (error) {
      if (!(error instanceof SousError && error.status === 404)) throw error;
    }
  }
  if (!isPath(first)) return false;
  const file = resolve(project, first);
  return existsSync(file) && statSync(file).isFile();
}

/** The inputs of a workflow from the options `run` does not know, or a wrong call for a prompt, which takes none. */
function inputsOf(parsed: Parsed, workflow: boolean): Record<string, string> {
  const [other] = parsed.others;
  if (!workflow && other) throw new Usage(`Unknown option ${other.flag}. Inputs go with a workflow, and no workflow is named ${parsed.positionals[0]!}.`);
  const inputs: Record<string, string> = {};
  for (const { flag, name, value } of parsed.others) {
    if (value === undefined) throw new Usage(`${flag} needs a value.`);
    inputs[name] = value;
  }
  return inputs;
}

/**
 * The `from` of --from <remote>[/<branch>]. The part before the first / is the remote when it is a
 * plain remote name, such as origin, and the rest is the branch. A path or a URL, such as
 * ./mirror.git or /srv/app.git, is a remote whole, and its default branch is the start.
 */
function fromOf(word: string): { remote: string; branch?: string } {
  const at = word.indexOf("/");
  const remote = word.slice(0, at);
  if (at < 1 || at === word.length - 1 || remote === "." || remote === ".." || !/^[A-Za-z0-9._-]+$/.test(remote)) return { remote: word };
  return { remote, branch: word.slice(at + 1) };
}

/** What `run` asks the API to start: a workflow with its inputs, or a prompt with its agent. */
async function startRequest(sous: Client, parsed: Parsed, project: string): Promise<StartRequest> {
  const [first, ...more] = parsed.positionals as [string, ...string[]];
  const workflow = await namesWorkflow(sous, first, project);
  const inputs = inputsOf(parsed, workflow);
  const agent = valueOf(parsed, "agent");
  if (agent !== undefined && workflow) throw new Usage("--agent goes with a prompt.");
  if (workflow && more.length) throw new Usage(`A workflow takes its inputs as --name value, not as more words: ${more.join(" ")}`);
  const place = valueOf(parsed, "place") as "worktree" | "folder" | undefined;
  const overseer = valueOf(parsed, "overseer");
  const envFile = valueOf(parsed, "env-file");
  const from = valueOf(parsed, "from");
  const sets = parsed.lists.set ?? [];
  const base = {
    project,
    ...(sets.length ? { set: sets } : {}),
    ...(place !== undefined ? { place } : {}),
    ...(parsed.options["hands-off"] ? { handsOff: true } : {}),
    ...(overseer !== undefined ? { overseer } : {}),
    ...(envFile !== undefined ? { envFile } : {}),
    ...(from !== undefined ? { from: fromOf(from) } : {}),
  };
  if (workflow) return { ...base, workflow: first, inputs };
  return { ...base, prompt: [first, ...more].join(" "), ...(agent !== undefined ? { agent } : {}) };
}

/** The line that says a run waits in the queue for a slot, with how many runs are ahead of it. */
const queuedLine = (id: string, ahead: number): string =>
  `Run ${id} waits for a slot, with ${ahead === 0 ? "no run" : ahead === 1 ? "1 run" : `${ahead} runs`} ahead of it.`;

/** Starts a run of a workflow or a prompt from this folder and prints its id, or with --wait waits for it. A run past its project's cap waits for a slot, and a line on the errors says so. */
export const run: Command = async (args) => {
  const known = { wait: false, json: false, "hands-off": false, overseer: true, place: true, "env-file": true, from: true, timeout: true, set: "many", agent: true } as const;
  const parsed = parse(args, known, true);
  if (!parsed.positionals.length) throw new Usage(RUN_USAGE);
  const timeout = timeoutOf(parsed);
  if (timeout !== undefined && !parsed.options.wait) throw new Usage("--timeout goes with --wait.");
  const place = valueOf(parsed, "place");
  if (place !== undefined && place !== "worktree" && place !== "folder") throw new Usage("--place takes worktree or folder.");
  const sous = await client();
  const started = await sous.runs.start(await startRequest(sous, parsed, process.cwd()));
  const { id } = started;
  if (!parsed.options.wait) {
    if (parsed.options.json) json(started);
    else out(id);
    if (started.queued && !parsed.options.json) err(queuedLine(id, started.queued.ahead));
    return 0;
  }
  err(`run ${id}`);
  if (started.queued) err(queuedLine(id, started.queued.ahead));
  return waitAndPrint(sous, id, timeout, parsed.options.json === true);
};

/** Waits for a run. Its exit code says why it returned. */
export const wait: Command = async (args) => {
  const parsed = parse(args, { timeout: true, json: false });
  const id = oneRun(parsed, "wait");
  const timeout = timeoutOf(parsed);
  return waitAndPrint(await client(), id, timeout, parsed.options.json === true);
};

/** Lists the runs, what needs the person first, or shows one run. --tree shows its frames. */
export const status: Command = async (args) => {
  const parsed = parse(args, { json: false, tree: false });
  if (parsed.positionals.length > 1) throw new Usage("status takes at most one run id.");
  if (parsed.options.tree && !parsed.positionals.length) throw new Usage("--tree goes with a run id.");
  const sous = await client();
  const [id] = parsed.positionals;
  if (id !== undefined) {
    const view = await sous.runs.get(id);
    if (parsed.options.json) json(view);
    else out(runText(view, parsed.options.tree === true));
    return 0;
  }
  const rows = await sous.runs.list();
  if (parsed.options.json) json(listed(rows));
  else out(listText(rows));
  return 0;
};

/** Prints a run's events in full, or with --entry an entry's transcript. -f follows them while the run runs. */
export const log: Command = async (args) => {
  const parsed = parse(args, { f: false, entry: true });
  if (parsed.positionals.length !== 1) throw new Usage("log takes one run id.");
  const id = parsed.positionals[0]!;
  const entry = valueOf(parsed, "entry");
  const follow = parsed.options.f === true;
  const sous = await client();
  if (entry !== undefined) {
    let count = 0;
    for (;;) {
      // The status is read before the lines, so the lines of the last read hold the turn's end.
      const ended = !follow || (await sous.runs.get(id)).status !== "running";
      const lines = await sous.runs.transcript(id, { entry, after: count });
      for (const line of lines) out(transcriptText(line));
      count += lines.length;
      if (ended) return 0;
      await sleep(EVERY_MS);
    }
  }
  let seen = 0;
  for (;;) {
    const view = await sous.runs.get(id);
    for (const event of view.events.filter((one) => one.seq > seen)) {
      out(eventText(event));
      seen = event.seq;
    }
    if (!follow || view.status !== "running") return 0;
    await sleep(EVERY_MS);
  }
};

/** Lists a run's artifacts, or prints one: artifacts <run> [<entry> <file>]. */
export const artifacts: Command = async (args) => {
  const parsed = parse(args, { json: false });
  const [id, entry, file] = parsed.positionals;
  if (id === undefined || (parsed.positionals.length !== 1 && parsed.positionals.length !== 3)) {
    throw new Usage("artifacts takes a run, and an entry and a file to print one: artifacts <run> [<entry> <file>].");
  }
  const sous = await client();
  if (entry !== undefined && file !== undefined) {
    const { data } = await sous.artifacts.read(id, { entry, file });
    process.stdout.write(Buffer.from(data));
    return 0;
  }
  const list = await sous.artifacts.list(id);
  if (parsed.options.json) json(list);
  else if (!list.length) out(`Run ${id} saved no files yet.`);
  else out(list.map((one) => `${one.entry}  ${one.file}  ${one.bytes} bytes`).join("\n"));
  return 0;
};

