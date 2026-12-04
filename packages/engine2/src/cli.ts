// The sous2 command. Each command reads and writes the run's files in the home, under the run's lock.
// Only the worker runs agents, apart from sous2 join, which opens one member's session in the
// person's terminal.

import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHarness } from "@sous-run/harnesses";
import { resolveAgent } from "./agents.js";
import { runByHand } from "./command.js";
import { ensureHome, homePaths, readConfig, VERSION, type HomePaths } from "./home.js";
import { createNotes, makePlace, removePlace } from "./place.js";
import { listLine, logEntries, openQuestion, question, shownStatus, statusJson, statusText, threadLine, type Shown } from "./show.js";
import {
  alive,
  appendMessage,
  createRun,
  listRuns,
  locked,
  markRead,
  newRunId,
  readMembers,
  readMessages,
  readRecord,
  readThread,
  runPaths,
  updateMember,
  updateRecord,
  type ResolvedAgent,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { APPROVED } from "./words.js";
import { runWorker } from "./worker.js";
import { bindInputs, DONE, findWorkflow, parseWorkflow, PERSON, promptTeam, teamOfNames, type Team } from "./workflow.js";

const HELP = `sous2 runs a team of agent sessions that hand work to each other, in the background.

  sous2 run "<prompt>"                  one session, named agent, that hands to done
  sous2 run --team a,b "<prompt>"       a chain: a hands to b, and the last hands to done
  sous2 run <workflow> [--input value]  .sous/workflows/<name>.md, then ~/.sous2/workflows
    --wait, --json        follow the run and print its result; print { id } as JSON
    --hands-off           nobody answers questions: agents decide and write .sous/notes.md
    --overseer <agent>    a session of that agent answers questions in your place
    --set <member>.effort=<level> or <member>.model=<name>, on run and on resume
  sous2 wait <run> [--timeout N] [--json]   wait for the run to end, N seconds at most
  sous2 status [run] [--json]           every run, waiting ones first, or one run and its thread
  sous2 log <run> [-f]                  the messages in full, -f follows the run
  sous2 tell <run> [member] "<text>"    answer a question, or tell a member, also mid-turn
  sous2 approve <run> [member]          approve what waits for your approval
  sous2 join <run> <member>             open the member's session here; it goes on when you leave
  sous2 stop <run>, sous2 resume <run>  stop and keep the sessions; go on after a stop or a kill
  sous2 discard <run>                   delete a run that ended, its worktree and its branch
  sous2 check <workflow> [--input value]    name the problems of a workflow file
  sous2 version, sous2 help

Members hand work on with the tool handoff(to, message), in a new git worktree of the run.
Agent files: .claude/agents/<name>.md, ~/.claude/agents/<name>.md, .codex/agents/<name>.toml.
Exit codes of wait and run --wait: 0 done, 1 failed, 2 wrong call or unknown run,
3 waits for the person, 4 stopped, 5 --timeout passed. check exits 1 on a problem.`;

/** The member --overseer adds. */
const OVERSEER = "overseer";

/** The effort levels each program takes, as the harnesses check them. */
const EFFORTS: Record<ResolvedAgent["program"], string[]> = {
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["none", "minimal", "low", "medium", "high", "xhigh"],
};

/** A wrong call: exit 2 with the reason. */
class Usage extends Error {}

/** A problem in what the call names: exit 1 with the reason. */
class Problem extends Error {}

interface Parsed {
  positionals: string[];
  flags: Record<string, string | true>;
  /** The values of a flag that may come more than once. */
  many: Record<string, string[]>;
  /** Unknown --name value pairs, when the command takes inputs. */
  inputs: Record<string, string>;
}

/** What a flag takes: true a value, false none, many a value each time it comes. */
type Flags = Record<string, boolean | "many">;

const RUN_FLAGS: Flags = { wait: false, json: false, team: true, "hands-off": false, overseer: true, set: "many" };

/** Splits the args by `known`. Other flags are inputs when `inputs` is set, else a wrong call. */
function parseArgs(args: string[], known: Flags, inputs = false): Parsed {
  const parsed: Parsed = { positionals: [], flags: {}, many: {}, inputs: {} };
  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!;
    const flag = /^--?([A-Za-z0-9][A-Za-z0-9_-]*)(?:=([\s\S]*))?$/.exec(arg);
    if (!flag || arg === "-") {
      parsed.positionals.push(arg);
      continue;
    }
    const [, name, inline] = flag as unknown as [string, string, string | undefined];
    const takes = Object.hasOwn(known, name) ? known[name] : undefined;
    const value = () => {
      if (inline !== undefined) return inline;
      const next = args[++at];
      if (next === undefined) throw new Usage(`${arg} needs a value.`);
      return next;
    };
    if (takes === "many") (parsed.many[name] ??= []).push(value());
    else if (takes === true) parsed.flags[name] = value();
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

const membersOf = (team: Team) => Object.keys(team.members).join(", ");

/** One --set: a member's effort or model. */
interface Setting {
  member: string;
  key: "effort" | "model";
  value: string;
}

/** Reads each --set <member>.<key>=<value>, and refuses one that names no member, setting or level. */
function readSettings(sets: string[], team: Team, agents: Record<string, ResolvedAgent>): Setting[] {
  return sets.map((set) => {
    const match = /^([^.=]+)\.([^=]+)=(.+)$/.exec(set);
    if (!match) throw new Usage(`--set ${set}: write it as <member>.effort=<level> or <member>.model=<name>.`);
    const [, member, key, value] = match as unknown as [string, string, string, string];
    if (!Object.hasOwn(team.members, member)) throw new Usage(`--set ${set}: the run has no member ${member}. Its members: ${membersOf(team)}.`);
    if (key !== "effort" && key !== "model") throw new Usage(`--set ${set}: ${key} is not a setting. Set effort or model.`);
    const program = agents[member]?.program ?? "claude";
    if (key === "effort" && !EFFORTS[program].includes(value)) {
      throw new Usage(`--set ${set}: ${program === "claude" ? "Claude Code" : "Codex"} has no effort ${value}. It takes ${EFFORTS[program].join(", ")}.`);
    }
    return { member, key, value };
  });
}

function applySettings(team: Team, settings: Setting[]): void {
  for (const { member, key, value } of settings) team.members[member]![key] = value;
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

/** Starts the run's worker, detached, with its output in worker.log. The run counts as running from here. */
function startWorker(run: RunPaths, cwd: string): void {
  locked(run, () => {
    updateRecord(run, (r) => {
      r.status = "running";
      delete r.pid;
    });
    const log = openSync(run.workerLog, "a");
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "_worker", run.id], { cwd, detached: true, stdio: ["ignore", log, log] });
    closeSync(log);
    // The worker writes its pid too, and it may be first.
    updateRecord(run, (r) => (r.pid ??= child.pid));
    child.unref();
  });
}

/** The team, brief and place a run starts with, from a workflow, --team or a prompt. */
function teamOf(home: HomePaths, parsed: Parsed, cwd: string) {
  const loaded = typeof parsed.flags.team === "string" || !parsed.positionals[0] ? undefined : loadWorkflow(home, parsed.positionals[0], parsed.inputs, cwd);
  if (loaded) {
    if (parsed.positionals.length > 1) throw new Usage(`A workflow takes its inputs as --name value, not as more words: ${parsed.positionals.slice(1).join(" ")}`);
    if (loaded.problems.length || !loaded.workflow) throw new Problem(`${loaded.file}:\n${loaded.problems.map((p) => `- ${p}`).join("\n")}`);
    const workflow: RunRecord["workflow"] = { name: loaded.workflow.name, file: loaded.file };
    return { team: loaded.workflow.team, place: loaded.workflow.place, brief: loaded.brief, inputs: loaded.inputs, workflow };
  }
  const brief = parsed.positionals.join(" ").trim();
  if (!brief) throw new Usage("sous2 run needs a prompt or a workflow. See sous2 help.");
  const given = Object.keys(parsed.inputs);
  if (given.length) throw new Usage(`Unknown flag --${given[0]}. Inputs go with a workflow, and no workflow is named ${parsed.positionals[0]}.`);
  let team = promptTeam();
  if (typeof parsed.flags.team === "string") {
    const made = teamOfNames(parsed.flags.team.split(",").map((name) => name.trim()).filter(Boolean));
    if (!made.team) throw new Usage(made.problems.join("\n"));
    team = made.team;
  }
  return { team, place: "worktree" as const, brief, inputs: {} };
}

/** Makes the run's record, its notes file, its first message and its place, and starts its worker. */
function startRun(home: HomePaths, args: string[], cwd: string): RunPaths {
  const parsed = parseArgs(args, RUN_FLAGS, true);
  const { team, place, brief, inputs, workflow } = teamOf(home, parsed, cwd);
  const overseer = typeof parsed.flags.overseer === "string" ? parsed.flags.overseer : undefined;
  if (overseer !== undefined) {
    if (Object.hasOwn(team.members, OVERSEER)) throw new Usage(`The team has a member named ${OVERSEER}, so --overseer cannot add one.`);
    team.members[OVERSEER] = { agent: overseer, fresh: false, to: Object.fromEntries(Object.keys(team.members).map((name) => [name, {}])) };
  }
  const agents: Record<string, ResolvedAgent> = {};
  for (const [name, member] of Object.entries(team.members)) agents[name] = resolveAgent(member.agent ?? name, cwd);
  applySettings(team, readSettings(parsed.many.set ?? [], team, agents));

  ensureHome(home);
  const id = newRunId();
  const run = runPaths(home, id);
  const made = makePlace(id, cwd, home.worktrees, place);
  const record: RunRecord = { id, status: "running", createdAt: new Date().toISOString(), projectDir: cwd, folder: made.folder, place: made.place, inputs, brief, team, agents };
  if (made.branch) record.branch = made.branch;
  if (workflow) record.workflow = workflow;
  if (parsed.flags["hands-off"]) record.handsOff = true;
  if (overseer !== undefined) record.overseer = OVERSEER;
  createRun(run, record);
  createNotes(made.folder);
  appendMessage(run, PERSON, team.start, brief);
  startWorker(run, cwd);
  return run;
}

const EXIT: Record<Shown, number> = { done: 0, failed: 1, interrupted: 1, running: 5, waiting: 3, stopped: 4 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    await sleep(200);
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

function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // It has ended.
  }
}

/**
 * Ends what a worker that died left: its process group, which holds the programs it started, and
 * the process group of each route's command that ran. `worker` is the worker the caller found
 * dead. When the record names another one by now, a command that ran at the same time started it,
 * and nothing is ended.
 */
async function endLeftovers(run: RunPaths, worker: number | undefined): Promise<void> {
  const commands = locked(run, () => {
    if (readRecord(run)!.pid !== worker) return undefined;
    return Object.entries(readMembers(run)).flatMap(([name, state]) => (state.commandPid === undefined ? [] : [{ name, pid: state.commandPid }]));
  });
  if (!commands) return;
  const groups = [worker, ...commands.map((command) => command.pid)].filter((pid): pid is number => pid !== undefined);
  for (const pid of groups) signal(-pid, "SIGTERM");
  const end = Date.now() + 3000;
  while (groups.some((pid) => alive(-pid)) && Date.now() < end) await sleep(100);
  for (const pid of groups) signal(-pid, "SIGKILL");
  for (const { name, pid } of commands) {
    updateMember(run, name, (s) => {
      if (s.commandPid === pid) delete s.commandPid;
    });
  }
}

const stopped = (reason: string) => (r: RunRecord) => Object.assign(r, { status: "stopped", endedAt: new Date().toISOString(), reason });

async function stopRun(run: RunPaths): Promise<void> {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  if (status === "waiting") {
    updateRecord(run, stopped("Stopped while it waited for the person."));
    return;
  }
  if (status === "interrupted") {
    await endLeftovers(run, record.pid);
    updateRecord(run, stopped("Stopped after its worker had ended. sous2 stop ended the programs and commands it left."));
    return;
  }
  if (status !== "running" || record.pid === undefined) return;
  signal(record.pid, "SIGTERM");
  const end = Date.now() + 10_000;
  while (shownStatus(readRecord(run)!) === "running" && Date.now() < end) await sleep(100);
  if (shownStatus(readRecord(run)!) !== "running") return;
  signal(record.pid, "SIGKILL");
  await endLeftovers(run, record.pid);
  updateRecord(run, stopped("Stopped by sous2 stop, which killed the worker after 10 seconds."));
}

/** Marks the questions `member` asked the person as answered. */
function answer(run: RunPaths, member: string): void {
  markRead(
    run,
    readMessages(run)
      .filter((m) => m.from === member && m.to === PERSON && !m.read)
      .map((m) => m.seq),
  );
}

/** Who gets a tell with no member: the asker, else the member at work, else the last one in the thread. */
function receiverOf(run: RunPaths, record: RunRecord): string {
  const asker = openQuestion(run)?.from;
  if (asker !== undefined && Object.hasOwn(record.team.members, asker)) return asker;
  const working = Object.entries(readMembers(run)).find(([, state]) => state.running)?.[0];
  if (working !== undefined) return working;
  const last = readMessages(run).at(-1);
  for (const name of [last?.to, last?.from]) if (name !== undefined && Object.hasOwn(record.team.members, name)) return name;
  return record.team.start;
}

/**
 * Sends a message from the person to a member. A run that waits goes on, a running one gets it in
 * the member's turn or next turn, and one that stopped keeps it for sous2 resume.
 */
function send(run: RunPaths, to: string | undefined, text: string, io: Io): number {
  return locked(run, () => {
    const record = readRecord(run)!;
    const status = shownStatus(record);
    // A run whose handoff to done went through is done, also while its worker closes the programs.
    if (status === "done" || readMessages(run).some((m) => m.to === DONE)) throw new Problem(`Run ${record.id} is done, so no member reads a message to it.`);
    const target = to ?? receiverOf(run, record);
    appendMessage(run, PERSON, target, text);
    answer(run, target);
    if (status === "waiting") startWorker(run, record.projectDir);
    if (status === "waiting" || status === "running") io.out(`Sent to ${target}.`);
    else io.out(`Sent to ${target}. Run ${record.id} is ${status}, so the message waits for sous2 resume ${record.id}.`);
    return 0;
  });
}

function tell(home: HomePaths, args: string[], io: Io): number {
  const [id, ...rest] = parseArgs(args, {}).positionals;
  if (id === undefined || rest.length === 0) throw new Usage('sous2 tell takes a run, a member if you like, and the message: sous2 tell <run> [member] "<message>".');
  const run = oneRun(home, [id], "tell");
  const record = readRecord(run)!;
  const member = rest.length > 1 ? rest.shift()! : undefined;
  if (member !== undefined && !Object.hasOwn(record.team.members, member)) throw new Usage(`Run ${id} has no member ${member}. Its members: ${membersOf(record.team)}.`);
  const text = rest.join(" ").trim();
  if (!text) throw new Usage("The message is empty.");
  return send(run, member, text, io);
}

function approve(home: HomePaths, args: string[], io: Io): number {
  const [id, member, ...extra] = parseArgs(args, {}).positionals;
  if (id === undefined || extra.length) throw new Usage("sous2 approve takes a run, and a member when more than one waits: sous2 approve <run> [member].");
  const run = oneRun(home, [id], "approve");
  return locked(run, () => {
    const open = readMessages(run).filter((m) => m.to === PERSON && !m.read && m.approval && (member === undefined || m.from === member));
    if (open.length === 0) throw new Problem(`Nothing in run ${id} waits for your approval${member === undefined ? "" : ` from ${member}`}.`);
    const senders = [...new Set(open.map((m) => m.from))];
    if (senders.length > 1) throw new Usage(`${senders.slice(0, -1).join(", ")} and ${senders.at(-1)} wait for your approval in run ${id}. Name one: sous2 approve ${id} <member>.`);
    return send(run, senders[0]!, APPROVED, io);
  });
}

/** The exit code of a join that a signal ended. */
const SIGNAL_CODES = { SIGINT: 130, SIGHUP: 129, SIGTERM: 143 } as const;
type Ending = keyof typeof SIGNAL_CODES;

/**
 * Waits until the worker has let go of the member's session. Gives the signal that made the person
 * give up first, from Ctrl-C or from `ended`, or undefined.
 */
async function waitForSession(run: RunPaths, member: string, ended: () => Ending | undefined): Promise<Ending | undefined> {
  let quit: Ending | undefined;
  const leave = () => {
    quit = "SIGINT";
  };
  process.on("SIGINT", leave);
  try {
    for (;;) {
      const gaveUp = quit ?? ended();
      if (gaveUp) return gaveUp;
      if (readMembers(run)[member]?.hold?.given) return undefined;
      // A worker that ended has no program open for the session.
      if (shownStatus(readRecord(run)!) !== "running") return undefined;
      await sleep(100);
    }
  } finally {
    process.off("SIGINT", leave);
  }
}

/**
 * Opens a member's session in this terminal. The member goes on with Continue the task after.
 * SIGTERM and SIGHUP end the wait for the session, or reach the program, and this process lives on
 * to let go of its hold, as it does when the program cannot start.
 */
async function joinRun(home: HomePaths, args: string[], io: Io): Promise<number> {
  const positionals = parseArgs(args, {}).positionals;
  if (positionals.length !== 2) throw new Usage("sous2 join takes a run and a member: sous2 join <run> <member>.");
  const [id, member] = positionals as [string, string];
  const run = oneRun(home, [id], "join");
  const record = readRecord(run)!;
  if (!Object.hasOwn(record.team.members, member)) throw new Usage(`Run ${id} has no member ${member}. Its members: ${membersOf(record.team)}.`);
  const status = shownStatus(record);
  if (status === "done") throw new Problem(`Run ${id} is done, so its members take no more turns. sous2 status ${id} --json gives their session ids.`);
  if (!readMembers(run)[member]?.sessionId) throw new Problem(`${member} has no session in run ${id} yet, so there is nothing to join.`);
  if (status === "interrupted") await endLeftovers(run, record.pid);
  let ended: Ending | undefined;
  const end = (name: Ending) => {
    ended ??= name;
  };
  const endings = ["SIGTERM", "SIGHUP"] as const;
  for (const name of endings) process.on(name, end);
  let holding = false;
  let opened = false;
  try {
    locked(run, () => {
      const hold = readMembers(run)[member]?.hold;
      if (hold && alive(hold.pid)) throw new Problem(`Process ${hold.pid} holds the session of ${member} already.`);
      const worker = shownStatus(readRecord(run)!) === "running";
      updateMember(run, member, (s) => (s.hold = { pid: process.pid, given: !worker }));
      holding = true;
    });
    const gaveUp = await waitForSession(run, member, () => ended);
    if (gaveUp) return SIGNAL_CODES[gaveUp];
    const agent = record.agents[member] ?? { program: "claude" as const };
    const config = readConfig(home);
    const configured = agent.program === "claude" ? config.claudePath : config.codexPath;
    const harness = createHarness(agent.program, configured ? { path: configured, setting: `${agent.program}Path in ${home.config}` } : {});
    const found = harness.find();
    if (!("path" in found)) throw new Problem(found.problem);
    const settings = record.team.members[member]!;
    const step = { sessionId: readMembers(run)[member]!.sessionId!, cwd: record.folder, ...pick({ model: settings.model ?? agent.model, effort: settings.effort ?? agent.effort, instructions: agent.instructions }) };
    const write = (name: string, text: string) => {
      const file = join(run.dir, name);
      writeFileSync(file, text, { mode: 0o600 });
      return file;
    };
    const program = harness.joinArgs(step, write);
    for (const note of program.notes) io.err(note);
    if (ended) return SIGNAL_CODES[ended];
    io.err(`Opening the session of ${member}. When you leave it, ${member} goes on with "Continue the task."`);
    const ignore = () => {};
    process.on("SIGINT", ignore);
    opened = true;
    try {
      const code = await runByHand(found.path, program.args, record.folder, program.env);
      // The program a forwarded signal ended gives 130. The join reports the signal it got.
      return ended ? SIGNAL_CODES[ended] : code;
    } finally {
      process.off("SIGINT", ignore);
    }
  } finally {
    for (const name of endings) process.off(name, end);
    if (opened) {
      locked(run, () => {
        answer(run, member);
        updateMember(run, member, (s) => {
          s.goOn = true;
          delete s.hold;
        });
        if (shownStatus(readRecord(run)!) === "waiting") startWorker(run, record.projectDir);
      });
    } else if (holding) {
      updateMember(run, member, (s) => {
        if (s.hold?.pid === process.pid) delete s.hold;
      });
    }
  }
}

/** The fields that have a value. */
function pick<T extends Record<string, string | undefined>>(fields: T): Partial<Record<keyof T, string>> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<Record<keyof T, string>>;
}

async function resume(home: HomePaths, args: string[], io: Io): Promise<number> {
  const parsed = parseArgs(args, { set: "many" });
  const run = oneRun(home, parsed.positionals, "resume");
  const record = readRecord(run)!;
  const status = shownStatus(record);
  if (status === "done") throw new Problem(`Run ${record.id} is done, so there is nothing to resume.`);
  if (status === "running") throw new Problem(`Run ${record.id} runs already.`);
  const settings = readSettings(parsed.many.set ?? [], record.team, record.agents);
  if (status === "interrupted") await endLeftovers(run, record.pid);
  locked(run, () => {
    // Another resume, a tell or a join may have started a worker since the status above.
    const now = shownStatus(readRecord(run)!);
    if (now === "running" || now === "done") throw new Problem(`Run ${record.id} ${now === "done" ? "is done, so there is nothing to resume" : "runs already"}.`);
    updateRecord(run, (r) => {
      applySettings(r.team, settings);
      delete r.endedAt;
      delete r.reason;
      delete r.limit;
    });
    startWorker(run, record.projectDir);
  });
  io.out(`Run ${record.id} goes on.`);
  return 0;
}

async function discard(home: HomePaths, args: string[], io: Io): Promise<number> {
  const run = oneRun(home, parseArgs(args, {}).positionals, "discard");
  const record = readRecord(run)!;
  const status = shownStatus(record);
  if (status === "running") throw new Problem(`Run ${record.id} runs. Stop it first with sous2 stop ${record.id}.`);
  if (status === "interrupted") await endLeftovers(run, record.pid);
  if (record.place === "worktree") removePlace(record.projectDir, home.worktrees, record.id, record.branch);
  rmSync(run.dir, { recursive: true, force: true });
  io.out(`Run ${record.id} is gone${record.place === "worktree" ? `, with its worktree and its branch ${record.branch ?? ""}` : ""}.`);
  return 0;
}

function status(home: HomePaths, args: string[], io: Io): number {
  const parsed = parseArgs(args, { json: false });
  if (parsed.positionals.length === 0) {
    const runs = listRuns(home).map((id) => runPaths(home, id));
    const waits = (run: RunPaths) => shownStatus(readRecord(run)!) === "waiting";
    const ordered = [...runs.filter(waits), ...runs.filter((run) => !waits(run))];
    if (parsed.flags.json) io.out(JSON.stringify(ordered.map(statusJson), null, 2));
    else io.out(ordered.length ? ordered.map(listLine).join("\n") : "No runs yet. Start one with sous2 run.");
    return 0;
  }
  const run = oneRun(home, parsed.positionals, "status");
  io.out(parsed.flags.json ? JSON.stringify(statusJson(run), null, 2) : statusText(run));
  return 0;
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
      const parsed = parseArgs(args, RUN_FLAGS, true);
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
    case "status":
      return status(home, args, io);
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
    case "tell":
      return tell(home, args, io);
    case "approve":
      return approve(home, args, io);
    case "join":
      return joinRun(home, args, io);
    case "stop": {
      const run = oneRun(home, parseArgs(args, {}).positionals, "stop");
      await stopRun(run);
      io.out(`Run ${run.id} is ${shownStatus(readRecord(run)!)}.`);
      return 0;
    }
    case "resume":
      return resume(home, args, io);
    case "discard":
      return discard(home, args, io);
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
