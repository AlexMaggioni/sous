// The sous command. Each command reads and writes the run's files in the home, under the run's lock.
// Only the worker runs agents, apart from sous join, which opens one member's session in the
// person's terminal.

import type { AppId, Project, StartRequest } from "@sous-run/view";
import { existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { agentProblems, resolveAgent, resolveTeam } from "./agents.js";
import { catalog } from "./catalog.js";
import { joinApps, openIn, runByHand, shellWord } from "./command.js";
import { runEnv } from "./env.js";
import { Problem, Usage } from "./errors.js";
import { helperTree, resumedHelpers, startWaitingStarter, stopTree, tellStopped, treeQuestion } from "./helpers.js";
import { addSousMembers, endLeftovers, launchRun, loadWorkflow, resumeOne, sleep, startWorker, type Launch } from "./runs.js";
import { forgetMemberMark, homePaths, memberMark, pinHome, VERSION, type HomePaths } from "./home.js";
import { limit } from "./limits.js";
import { hasCommit, memberPlaceId, removePlace } from "./place.js";
import { round, schedule, scheduleFromPage, type RoundDeps } from "./schedules.js";
import { serve, type Answer, type PageAction } from "./serve.js";
import { listTrees, treeJson, treeLines } from "./tree.js";
import { applySettings, checkedSettings, membersOf, offerReader } from "./settings.js";
import { installService, serviceInstalled, serviceSetup, serviceStatus, uninstallService } from "./service.js";
import { joinRefusal, logEntries, needsYou, openQuestion, receiverOf, shownStatus, starterQuestion, statusJson, statusText, threadLine, type Shown } from "./show.js";
import {
  alive,
  appendBrief,
  appendMessage,
  listRuns,
  locked,
  markRead,
  memberFolder,
  readMembers,
  readMessages,
  readRecord,
  readThread,
  runPaths,
  updateMember,
  type RunMember,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { installSkill, skillStatus, staleNote, uninstallSkill } from "./skill.js";
import { APPROVED, joined } from "./words.js";
import { harnessMaker, runWorker } from "./worker.js";
import { DONE, findOldWorkflow, findWorkflow, isPlace, OVERSEER, PERSON, promptTeam, SETUP, teamOfNames } from "./workflow.js";

const HELP = `sous runs a team of agent sessions that hand work to each other, in the background.

  sous run [--team a,b] "<prompt>"     one session, named agent, or a chain: a hands to b, then done
  sous run <workflow> [--input value]  .sous/workflows/<name>.md, then ~/.sous/workflows
    --wait, --json        follow the run and print its result; print { id } as JSON
    --hands-off, --overseer <agent>   nobody answers questions, or that agent does in your place
    --set [<member>.]model|effort|harness=<value>, on run and resume; --place worktree|folder
    --env-file <path>     variables for each turn and route command, read again each time
  sous wait <run> [--timeout N] [--json]   wait for the run to end, N seconds at most
  sous status [run] [--tree] [--json]  runs and helpers, what needs you first, or one run's thread
  sous log <run> [-f]                  the messages in full, -f follows the run
  sous tell <run> [member|a,b] "<text>"   answer a question, or tell members, also mid-turn
  sous approve <run> [member] [--note "<text>"]   approve what waits for you, with a note
  sous join <run> <member>             open the member's session here; it goes on when you leave
  sous stop <run>, sous resume <run>   stop and keep the sessions; go on after a stop or a kill
  sous discard <run>, sous version     delete an ended run, its worktrees and branches; the version
  sous check <workflow|agent> [--input value]   name the file's problems; exit 1 if it has any
  sous catalog [--json]                the harnesses ready here, their models, workflows and agents
  sous serve [--port N] [--no-open]    a page of the runs, to watch, answer and approve them
  sous schedule [on|off <workflow>] [--json]   turn a workflow's schedule on or off, or list them
  sous service install|uninstall|status [--json]   sous serve at login
  sous skill install|uninstall|status [--json]     the skill that tells agents how to drive sous
Members call handoff(to, message) and start(name, prompt, ...) for helpers; sous: limits commands.
wait and run --wait exit 0 done, 1 failed, 2 wrong call, 3 waits for you, 4 stopped, 5 timed out.`;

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

const RUN_FLAGS: Flags = { wait: false, json: false, team: true, "hands-off": false, overseer: true, set: "many", place: true, "env-file": true };

/** The args of sous run. With --wait, --timeout is the wait's, as in sous wait, not an input. */
function runArgs(args: string[]): Parsed {
  const parsed = parseArgs(args, RUN_FLAGS, true);
  return parsed.flags.wait ? parseArgs(args, { ...RUN_FLAGS, timeout: true }, true) : parsed;
}

/** The --timeout of a wait in milliseconds, or undefined for none. */
function timeoutOf(parsed: Parsed): number | undefined {
  if (parsed.flags.timeout === undefined) return undefined;
  const seconds = Number(parsed.flags.timeout);
  if (!(seconds >= 0)) throw new Usage("--timeout takes a number of seconds.");
  return seconds * 1000;
}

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
    else throw new Usage(`Unknown flag ${arg}. See sous help.`);
  }
  return parsed;
}

function oneRun(home: HomePaths, positionals: string[], command: string): RunPaths {
  return oneRecord(home, positionals, command).run;
}

/** The run the positionals name, with its record as read once here. What a command prints from this record, such as the head line of sous status, shows the run as it was at this read, even when sous discard deletes the run later. */
function oneRecord(home: HomePaths, positionals: string[], command: string): { run: RunPaths; record: RunRecord } {
  if (positionals.length !== 1) throw new Usage(`sous ${command} takes one run id.`);
  const run = runPaths(home, positionals[0]!);
  const record = readRecord(run);
  if (!record) throw new Usage(`There is no run ${positionals[0]}. sous status lists the runs.`);
  return { run, record };
}

/**
 * sous check: the problems of a workflow file and of its members' agent files, or, when no
 * workflow has the name, of the agent file of that name. A bad avatar line is a problem here, and
 * sous run still starts with it.
 */
function check(home: HomePaths, args: string[], cwd: string, out: (text: string) => void): number {
  const parsed = parseArgs(args, {}, true);
  if (parsed.positionals.length !== 1) throw new Usage("sous check takes one workflow: a name or a path to a .md file.");
  const name = parsed.positionals[0]!;
  const loaded = loadWorkflow(name, parsed.inputs, cwd, home.workflows);
  if (loaded) {
    const members = Object.entries(loaded.workflow?.team.members ?? {});
    const files = new Set(members.flatMap(([member, { agent }]) => resolveAgent(agent ?? member, cwd).file ?? []));
    // With no --input flag, a file with an on: block is checked with its on.inputs, which parseWorkflow binds.
    const problems = loaded.on && Object.keys(parsed.inputs).length === 0 ? loaded.fileProblems : loaded.problems;
    // A harness line on an agent file is named also in a file with other problems.
    const lines = Object.entries(loaded.team?.members ?? {}).filter(([, member]) => member.harness !== undefined);
    const harness = resolveTeam({ start: "", members: Object.fromEntries(lines) }, cwd).problems;
    return report(loaded.file, [...problems, ...harness, ...[...files].flatMap(agentProblems)], out);
  }
  const agent = resolveAgent(name, cwd).file;
  if (agent !== undefined) return report(agent, agentProblems(agent), out);
  refuseOldWorkflow(name, cwd, home);
  throw new Usage(`There is no workflow ${name} in .sous/workflows or ${home.workflows}.`);
}

/** Says the file is fine and gives 0, or lists its problems and gives 1. */
function report(file: string, problems: string[], out: (text: string) => void): number {
  if (problems.length === 0) {
    out(`${file} is fine.`);
    return 0;
  }
  out(`${file} has ${problems.length === 1 ? "a problem" : `${problems.length} problems`}:`);
  for (const problem of problems) out(`- ${problem}`);
  return 1;
}

/** Refuses a name that stands for a JavaScript workflow of the old sous, rather than take it for a prompt. */
function refuseOldWorkflow(name: string, cwd: string, home: HomePaths): void {
  const file = findOldWorkflow(name, cwd, home.workflows);
  if (file) throw new Usage(`${file} is a JavaScript workflow of the old sous. This sous runs only .md workflows, from .sous/workflows or ${home.workflows}.`);
}

/**
 * The team, brief and place a run starts with, from a workflow, --team or a prompt. A run that a
 * schedule fires reports only the file's own problems, as one line with no file path: its inputs
 * are the on: block's, which the file's problems name already.
 */
function teamOf(home: HomePaths, parsed: Parsed, cwd: string, fired = false) {
  const loaded = typeof parsed.flags.team === "string" || !parsed.positionals[0] ? undefined : loadWorkflow(parsed.positionals[0], parsed.inputs, cwd, home.workflows);
  if (loaded) {
    if (parsed.positionals.length > 1) throw new Usage(`A workflow takes its inputs as --name value, not as more words: ${parsed.positionals.slice(1).join(" ")}`);
    if (fired && (loaded.fileProblems.length || !loaded.workflow)) throw new Problem(loaded.fileProblems.join(" "));
    if (loaded.problems.length || !loaded.workflow) throw new Problem(`${loaded.file}:\n${loaded.problems.map((p) => `- ${p}`).join("\n")}`);
    const workflow: RunRecord["workflow"] = { name: loaded.workflow.name, file: loaded.file };
    return { team: loaded.workflow.team, place: loaded.workflow.place, copy: loaded.workflow.copy, brief: loaded.brief, inputs: loaded.inputs, workflow };
  }
  if (typeof parsed.flags.team !== "string" && parsed.positionals.length === 1) refuseOldWorkflow(parsed.positionals[0]!, cwd, home);
  const brief = parsed.positionals.join(" ").trim();
  if (!brief) throw new Usage("sous run needs a prompt or a workflow. See sous help.");
  const given = Object.keys(parsed.inputs);
  if (given.length) throw new Usage(`Unknown flag --${given[0]}. Inputs go with a workflow, and no workflow is named ${parsed.positionals[0]}.`);
  let team = promptTeam();
  if (typeof parsed.flags.team === "string") {
    const made = teamOfNames(parsed.flags.team.split(",").map((name) => name.trim()).filter(Boolean));
    if (!made.team) throw new Usage(made.problems.join("\n"));
    team = made.team;
  }
  return { team, place: "worktree" as const, copy: [] as string[], brief, inputs: {} };
}

/**
 * The launch of the run sous run names, in a new worktree of the project or in the project folder.
 * --place wins over the workflow's line, and --place worktree needs a git repository with a commit.
 * Its refusal from the page names no flag, since the page has none. A run that a schedule fires has
 * the schedule's mark, which the record keeps.
 */
function planRun(home: HomePaths, parsed: Parsed, cwd: string, by: { schedule?: RunRecord["schedule"]; page?: true } = {}): Launch {
  const { schedule } = by;
  const asked = parsed.flags.place;
  if (asked !== undefined && !isPlace(asked)) throw new Usage("--place takes worktree or folder.");
  if (asked === "worktree" && !hasCommit(cwd)) {
    const start = by.page ? "A run in a worktree needs" : "--place worktree needs";
    throw new Usage(`${start} a git repository with a commit, and ${cwd} is in none. ${by.page ? "Start it in the folder." : "Leave --place out to work in the folder."}`);
  }
  const { team, place: said, copy, brief, inputs, workflow } = teamOf(home, parsed, cwd, schedule !== undefined);
  const place = asked ?? said;
  const envFile = typeof parsed.flags["env-file"] === "string" ? resolve(cwd, parsed.flags["env-file"]) : undefined;
  if (envFile !== undefined && !existsSync(envFile)) throw new Usage(`--env-file names ${envFile}, and there is no such file.`);
  const overseer = typeof parsed.flags.overseer === "string" ? parsed.flags.overseer : undefined;
  if (overseer !== undefined && Object.hasOwn(team.members, OVERSEER)) throw new Usage(`The team has a member named ${OVERSEER}, so --overseer cannot add one.`);
  return {
    home,
    projectDir: cwd,
    from: cwd,
    place,
    team,
    brief,
    inputs,
    copy,
    ...(workflow ? { workflow } : {}),
    ...(parsed.flags["hands-off"] ? { handsOff: true } : {}),
    ...(overseer !== undefined ? { overseer } : {}),
    ...(envFile !== undefined ? { envFile } : {}),
    ...(schedule ? { schedule } : {}),
  };
}

/**
 * Reads each --set against the team as launchRun will join it, on a copy, and makes the launch
 * write them. Only the programs the settings ask are read, before any run exists.
 */
async function settleSets(home: HomePaths, launch: Launch, sets: string[]): Promise<void> {
  if (!sets.length) return;
  const copied = { ...launch, team: structuredClone(launch.team) };
  const { agents, added } = addSousMembers(copied);
  const settings = await checkedSettings(sets, copied.team, agents, { by: "run", added }, offerReader(harnessMaker(home)));
  launch.settle = (team, agents) => applySettings(team, agents, settings);
}

/**
 * What the round needs from main.ts: a start that runs sous run of the schedule's workflow in its
 * project, with the on: block's inputs, --hands-off and --overseer, and gives the run's id. A
 * workflow file that is gone throws a Problem, since planRun would take its name for a prompt.
 * The parsed command is built by hand, so no input ever becomes a flag. Recovery's resume is
 * resumeOne with no settings, and only of a run still interrupted, so a sous stop meanwhile wins.
 */
function scheduleDeps(home: HomePaths): RoundDeps {
  return {
    resume: (id) => resumeOne(runPaths(home, id), [], true),
    start({ project, workflow, on, minute }) {
      if (!findWorkflow(workflow, project, home.workflows)) throw new Problem(`No workflow ${workflow} in ${project} or in ${home.workflows}.`);
      const parsed: Parsed = { positionals: [workflow], flags: {}, many: {}, inputs: { ...on.inputs } };
      if (on.handsOff) parsed.flags["hands-off"] = true;
      if (on.overseer !== undefined) parsed.flags.overseer = on.overseer;
      return launchRun(planRun(home, parsed, project, { schedule: { project, workflow, minute } })).id;
    },
  };
}

/** The time of sous _round --at, which a wrong call, a missing time and one that cannot be read refuse with the usage line. */
function roundTime(args: string[]): Date {
  let at: Date | undefined;
  try {
    const parsed = parseArgs(args, { at: true });
    if (typeof parsed.flags.at === "string" && parsed.positionals.length === 0) at = isoTime(parsed.flags.at);
  } catch {
    // An unknown flag or an --at with no value is a wrong call too, with the same line.
  }
  if (at === undefined) throw new Usage("sous _round takes --at <ISO time>.");
  return at;
}

/** A date, a time to the minute or finer, and a zone, as toISOString writes it: 2026-12-06T15:00Z. */
const ISO_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d{1,3})?)?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/** The time an ISO string names, or undefined for any other string, so 1 is never the year 2001. */
function isoTime(text: string): Date | undefined {
  const match = ISO_TIME.exec(text);
  const at = new Date(text);
  if (match === null || Number.isNaN(at.getTime())) return undefined;
  const offset = match[2] === undefined ? 0 : (match[2] === "-" ? -1 : 1) * (Number(match[3]) * 60 + Number(match[4])) * 60_000;
  // Date reads 02-31 as a day in March. Its wall time, read back, shows that.
  return new Date(at.getTime() + offset).toISOString().slice(0, 16) === match[1] ? at : undefined;
}

/** A workflow's name in a start from the page: one word, never a path. */
const WORKFLOW_NAME = /^\w[\w.-]*$/;

/**
 * Starts the run the page's Start asks for, in a known project's folder, as sous run would there.
 * A session's team is its agent, or agent when none is picked, so its prompt is never read as a
 * workflow's name. A team is a chain of its agents with the brief. A workflow must be found by
 * name in the project or in the home's workflows. planRun reads the place in the page's words.
 */
function startFromPage(home: HomePaths, request: StartRequest, projects: Project[]): RunPaths {
  const project = projects.find((known) => known.dir === request.project);
  if (!project) throw new Usage(`There is no known project at ${request.project}.`);
  const parsed: Parsed = { positionals: [], flags: {}, many: {}, inputs: {} };
  if (request.size === "session") {
    parsed.flags.team = request.agent ?? "agent";
    parsed.positionals.push(request.prompt);
  } else if (request.size === "team") {
    parsed.flags.team = request.agents.join(",");
    parsed.positionals.push(request.brief);
  } else {
    if (!WORKFLOW_NAME.test(request.workflow) || request.workflow.endsWith(".md") || !findWorkflow(request.workflow, project.dir, home.workflows)) {
      throw new Usage(`No workflow ${request.workflow} in ${project.dir} or in ${home.workflows}.`);
    }
    parsed.positionals.push(request.workflow);
    parsed.inputs = { ...request.inputs };
  }
  if (request.place !== undefined) parsed.flags.place = request.place;
  return launchRun(planRun(home, parsed, project.dir, { page: true }));
}

/**
 * Opens the page's Join: the app runs sous join for the member in the member's folder. The line
 * runs this sous as startWorker starts a worker, node with its flags on this cli file, with
 * SOUS_HOME set, so an app opened from the Dock needs no sous on its PATH. joinRefusal refuses
 * first, and sous join keeps its own checks.
 */
async function joinFromPage(home: HomePaths, id: string, member: string, app: AppId): Promise<string> {
  const found = joinApps().find((known) => known.id === app);
  if (!found) throw new Usage(`No app ${app}.`);
  const run = oneRun(home, [id], "join");
  const record = readRecord(run)!;
  const refusal = joinRefusal(run, record, member);
  if (!refusal.can) throw Object.hasOwn(record.team.members, member) ? new Problem(refusal.why) : new Usage(refusal.why);
  const line = [`SOUS_HOME=${shellWord(resolve(home.home))}`, ...[process.execPath, ...process.execArgv, process.argv[1]!].map(shellWord), "join", id, member].join(" ");
  await openIn(app, memberFolder(run, record, member), line);
  return `Opened the session of ${member} in ${found.name}.`;
}

const EXIT: Record<Shown, number> = { done: 0, failed: 1, interrupted: 1, running: 5, waiting: 3, stopped: 4 };

type Followed = { status: Shown; found?: ReturnType<typeof treeQuestion>; record: RunRecord };
/**
 * Waits until the run is no longer running, or the timeout passes. Each new thread line goes to
 * `each`. With tree, it also stops once a question in the run's tree waits for the person, and
 * gives that question as found. It gives the record it read last. first is the run's record as the
 * command read it, which the first look uses. A run that sous discard deleted meanwhile is gone.
 */
async function follow(run: RunPaths, timeoutMs: number | undefined, options: { each?: (line: string) => void; tree?: boolean } = {}, first?: RunRecord): Promise<Followed> {
  const end = timeoutMs === undefined ? Infinity : Date.now() + timeoutMs;
  let shown = 0;
  let record = first;
  for (;;) {
    record ??= readRecord(run);
    if (!record) throw new Problem(`Run ${run.id} is gone.`);
    const status = shownStatus(record);
    const thread = readThread(run);
    for (const item of thread.slice(shown)) options.each?.(threadLine(item, record.parent));
    shown = thread.length;
    const found = options.tree && status === "running" ? treeQuestion(run) : undefined;
    if (status !== "running" || Date.now() >= end || found) return { status, found, record };
    record = undefined;
    await sleep(200);
  }
}

/**
 * Prints how the run ended and gives wait's exit code. A run that still runs with a question for
 * the person in its tree gives 3, and the helper the question is in, when it is in one. A waiting
 * run whose question is not there and whose record is gone was discarded after follow read it, and
 * this throws "Run <id> is gone.".
 */
function ending(run: RunPaths, { status, found: inTree, record }: Followed, json: boolean, io: Io): number {
  const found = status === "waiting" ? { question: openQuestion(run), helper: undefined } : inTree;
  if (status === "waiting" && !found?.question && !readRecord(run)) throw new Problem(`Run ${run.id} is gone.`);
  const open = found?.question;
  const asks = open?.text;
  // A helper's question that is no approval went to the member that started the helper.
  const to = open && status === "waiting" && starterQuestion(run, record)?.seq === open.seq ? { run: record.parent!.run, member: record.parent!.member } : undefined;
  if (json) {
    // As sous status --json: the question, and approval when the member waits for one.
    const asked = asks !== undefined ? { question: asks, ...(open?.approval ? { approval: true } : {}), ...(found?.helper ? { helper: found.helper } : {}), ...(to ? { to } : {}) } : {};
    io.out(JSON.stringify({ id: record.id, status, ...(record.result !== undefined ? { result: record.result } : {}), ...(record.reason !== undefined ? { reason: record.reason } : {}), ...asked }));
  } else if (status === "done") io.out(record.result ?? "");
  else if (status === "waiting" || open) {
    io.out(asks ?? "");
    if (found?.helper) io.err(`It is in run ${found.helper}, a helper of run ${record.id}, which still runs.`);
    if (to) io.err(`It is a question to ${to.member} of run ${to.run}, which started this run.`);
  } else if (status === "running") io.err(`Run ${record.id} still runs. The timeout passed.`);
  else if (status === "interrupted") io.err(`Run ${record.id} was interrupted: its worker ended without writing how the run ended. See ${run.workerLog}.`);
  else io.err(`Run ${record.id} ${status}: ${record.reason ?? ""}`);
  return open && status === "running" ? EXIT.waiting : EXIT[status];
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

/**
 * Sends a message from the person to members, or to the receiver when `to` is undefined. A run that
 * waits goes on, a running one gets it in the member's turn or next turn, and one that stopped keeps
 * it for sous resume. A send to several writes one line per member, each after the first with group
 * set to the first line's seq, and starts one worker. by is the member whose sous tell sends it,
 * which may not answer an approval, so a send by a member to one that waits for one writes nothing.
 */
function send(run: RunPaths, to: string[] | undefined, text: string, io: Io, by?: RunMember): number {
  return locked(run, () => {
    const record = readRecord(run)!;
    const status = shownStatus(record);
    // A run whose handoff to done went through is done, also while its worker closes the programs.
    if (status === "done" || readMessages(run).some((m) => m.to === DONE)) throw new Problem(`Run ${record.id} is done, so no member reads a message to it.`);
    const targets = to ?? [receiverOf(run, record)];
    const approves = by && targets.find((target) => readMessages(run).some((m) => m.from === target && m.to === PERSON && !m.read && m.approval));
    if (approves) throw new Problem(`Run ${record.id}: ${approves} waits for the person's approval, which only the person gives. Tell it after the person answers.`);
    const first = appendMessage(run, PERSON, targets[0]!, text, { by });
    for (const target of targets.slice(1)) appendMessage(run, PERSON, target, text, { group: first.seq, by });
    if (targets.includes(record.team.start)) appendBrief(run, record);
    for (const target of targets) answer(run, target);
    if (status === "waiting") startWorker(run, record.projectDir);
    const names = joined(targets);
    if (status === "waiting" || status === "running") io.out(`Sent to ${names}.`);
    else io.out(`Sent to ${names}. Run ${record.id} is ${status}, so the message waits for sous resume ${record.id}.`);
    return 0;
  });
}

function tell(home: HomePaths, args: string[], io: Io): number {
  const [id, ...rest] = parseArgs(args, {}).positionals;
  if (id === undefined || rest.length === 0) throw new Usage('sous tell takes a run, a member if you like, and the message: sous tell <run> [member] "<message>".');
  // A comma is safe to split on, since no member's name has one.
  const members = rest.length > 1 ? rest.shift()!.split(",") : undefined;
  // A member's shell marks its sous calls, so its tell names it. The person's own tell has no by.
  const mark = memberMark();
  return tellRun(home, id, members, rest.join(" "), io, mark?.run ? { run: mark.run, member: mark.member } : undefined);
}

/** What sous tell does once its args are read. The page's box and its Send back call it too, with no by. */
function tellRun(home: HomePaths, id: string, list: string[] | undefined, message: string, io: Io, by?: RunMember): number {
  const run = oneRun(home, [id], "tell");
  const members = list && [...new Set(list)];
  const record = readRecord(run)!;
  if (members !== undefined && members.length === 0) throw new Usage("Name a member to tell, or none.");
  for (const member of members ?? []) if (!Object.hasOwn(record.team.members, member)) throw new Usage(`Run ${id} has no member ${member}. Its members: ${membersOf(record.team)}.`);
  const text = message.trim();
  if (!text) throw new Usage("The message is empty.");
  return send(run, members, text, io, by);
}

/** sous approve: sends Approved., or Approved., a blank line and the trimmed --note when it has text. */
function approve(home: HomePaths, args: string[], io: Io): number {
  const parsed = parseArgs(args, { note: true });
  const [id, member, ...extra] = parsed.positionals;
  if (id === undefined || extra.length) throw new Usage("sous approve takes a run, and a member when more than one waits: sous approve <run> [member].");
  const note = typeof parsed.flags.note === "string" ? parsed.flags.note.trim() : "";
  const run = oneRun(home, [id], "approve");
  return locked(run, () => {
    const open = readMessages(run).filter((m) => m.to === PERSON && !m.read && m.approval && (member === undefined || m.from === member));
    if (open.length === 0) throw new Problem(`Nothing in run ${id} waits for your approval${member === undefined ? "" : ` from ${member}`}.`);
    const senders = [...new Set(open.map((m) => m.from))];
    if (senders.length > 1) throw new Usage(`${joined(senders)} wait for your approval in run ${id}. Name one: sous approve ${id} <member>.`);
    return send(run, [senders[0]!], note ? `${APPROVED}\n\n${note}` : APPROVED, io);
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
  if (positionals.length !== 2) throw new Usage("sous join takes a run and a member: sous join <run> <member>.");
  const [id, member] = positionals as [string, string];
  const run = oneRun(home, [id], "join");
  const record = readRecord(run)!;
  if (!Object.hasOwn(record.team.members, member)) throw new Usage(`Run ${id} has no member ${member}. Its members: ${membersOf(record.team)}.`);
  const status = shownStatus(record);
  if (status === "done") throw new Problem(`Run ${id} is done, so its members take no more turns. sous status ${id} --json gives their session ids.`);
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
    const harness = harnessMaker(home)(agent.program);
    const found = harness.find();
    if (!("path" in found)) throw new Problem(found.problem);
    const settings = record.team.members[member]!;
    const folder = memberFolder(run, record, member);
    const step = { sessionId: readMembers(run)[member]!.sessionId!, cwd: folder, ...pick({ model: settings.model ?? agent.model, effort: settings.effort ?? agent.effort, instructions: agent.instructions }) };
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
      const code = await runByHand(found.path, program.args, folder, { ...runEnv(record), ...program.env, SOUS_RUN_ID: run.id, SOUS_MEMBER: member });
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

/** Resumes the run, then each of its helpers that was stopped or interrupted, as resumedHelpers says. A helper's starter whose run waits goes on too, and the resume says so. --set is the run's own. */
async function resume(home: HomePaths, args: string[], io: Io): Promise<number> {
  const parsed = parseArgs(args, { set: "many" });
  const run = oneRun(home, parsed.positionals, "resume");
  const record = readRecord(run)!;
  const status = shownStatus(record);
  if (status === "done") throw new Problem(`Run ${record.id} is done, so there is nothing to resume.`);
  if (status === "running") throw new Problem(`Run ${record.id} runs already.`);
  const sets = parsed.many.set ?? [];
  const added = [...(record.setup ? [SETUP] : []), ...(record.overseer !== undefined ? [record.overseer] : [])];
  await resumeOne(run, await checkedSettings(sets, record.team, record.agents, { by: "resume", added }, offerReader(harnessMaker(home))));
  io.out(`Run ${record.id} goes on.`);
  const starter = startWaitingStarter(run);
  if (starter) io.out(`Its starter, ${starter.member} of run ${starter.run}, goes on.`);
  let code = 0;
  for (const { run: child, helper } of resumedHelpers(run)) {
    try {
      await resumeOne(child, []);
      io.out(`Its helper ${helper.name}, run ${child.id}, goes on.`);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      io.err(`sous: ${error.message}`);
      code = 1;
    }
  }
  return code;
}

/** Deletes the run and its helpers, each with its worktree and branch. None of them may run. */
async function discard(home: HomePaths, args: string[], io: Io): Promise<number> {
  const run = oneRun(home, parseArgs(args, {}).positionals, "discard");
  const tree = [...helperTree(run).reverse(), { run, helper: undefined }];
  for (const { run: one, helper } of tree) {
    if (shownStatus(readRecord(one)!) === "running") throw new Problem(`${helper ? `Its helper ${helper.name}, run ${one.id},` : `Run ${one.id}`} runs. Stop the run first with sous stop ${run.id}.`);
  }
  for (const { run: one, helper } of tree) {
    const record = readRecord(one)!;
    if (shownStatus(record) === "interrupted") await endLeftovers(one, record.pid);
    for (const [name, state] of Object.entries(readMembers(one))) {
      if (state.branch) removePlace(record.projectDir, home.worktrees, memberPlaceId(record.id, name), state.branch);
    }
    if (record.place === "worktree") removePlace(record.projectDir, home.worktrees, record.id, record.branch);
    rmSync(one.dir, { recursive: true, force: true });
    const what = record.place === "worktree" ? `, with its worktree and its branch ${record.branch ?? ""}` : "";
    io.out(helper ? `Its helper ${helper.name}, run ${record.id}, is gone${what}.` : `Run ${record.id} is gone${what}.`);
  }
  return 0;
}

function status(home: HomePaths, args: string[], io: Io): number {
  const parsed = parseArgs(args, { json: false, tree: false });
  if (parsed.flags.tree) {
    const { run, record } = oneRecord(home, parsed.positionals, "status --tree");
    io.out(parsed.flags.json ? JSON.stringify(treeJson(run, record), null, 2) : treeLines(run, record).join("\n"));
    return 0;
  }
  if (parsed.positionals.length === 0) {
    if (parsed.flags.json) {
      // Each run's record is read once, so a run discarded meanwhile is left out and fails nothing.
      const runs = listRuns(home).flatMap((id) => {
        const run = runPaths(home, id);
        const record = readRecord(run);
        return record ? [{ run, record, needs: needsYou(run, record) }] : [];
      });
      io.out(JSON.stringify([...runs.filter((one) => one.needs), ...runs.filter((one) => !one.needs)].map(({ run, record }) => statusJson(run, record)), null, 2));
      return 0;
    }
    const lines = listTrees(home);
    io.out(lines.length ? lines.join("\n") : "No runs yet. Start one with sous run.");
    return 0;
  }
  const { run, record } = oneRecord(home, parsed.positionals, "status");
  io.out(parsed.flags.json ? JSON.stringify(statusJson(run, record), null, 2) : statusText(run, record));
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
      const parsed = runArgs(args);
      const timeout = timeoutOf(parsed);
      const launch = planRun(home, parsed, cwd);
      await settleSets(home, launch, parsed.many.set ?? []);
      const run = launchRun(launch);
      if (!parsed.flags.wait) {
        io.out(parsed.flags.json ? JSON.stringify({ id: run.id }) : run.id);
        return 0;
      }
      io.err(`run ${run.id}`);
      return ending(run, await follow(run, timeout, { each: io.err, tree: true }), parsed.flags.json === true, io);
    }
    case "wait": {
      const parsed = parseArgs(args, { timeout: true, json: false });
      const { run, record } = oneRecord(home, parsed.positionals, "wait");
      return ending(run, await follow(run, timeoutOf(parsed), { tree: true }, record), parsed.flags.json === true, io);
    }
    case "status":
      return status(home, args, io);
    case "log": {
      const parsed = parseArgs(args, { f: false, follow: false });
      const run = oneRun(home, parsed.positionals, "log");
      let { text, count } = logEntries(run);
      if (text) io.out(text);
      if (!parsed.flags.f && !parsed.flags.follow) return 0;
      await follow(run, undefined, { each: () => {
        ({ text, count } = logEntries(run, count));
        if (text) io.out(text);
      } });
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
      await stopTree(run);
      const stopped = readRecord(run);
      io.out(stopped ? `Run ${run.id} is ${shownStatus(stopped)}.` : `Run ${run.id} is gone.`);
      const told = tellStopped(run);
      if (told) io.out(`Its starter, ${told.member} of run ${told.run}, gets a message that it stopped.`);
      for (const { run: child, helper, record } of helperTree(run)) io.out(`Its helper ${helper.name}, run ${child.id}, is ${shownStatus(record)}.`);
      return 0;
    }
    case "resume":
      return resume(home, args, io);
    case "discard":
      return discard(home, args, io);
    case "check":
      return check(home, args, cwd, io.out);
    case "serve": {
      const parsed = parseArgs(args, { port: true, "no-open": false });
      if (parsed.positionals.length) throw new Usage("sous serve takes no run. Its page lists them all.");
      const port = parsed.flags.port === undefined ? undefined : Number(parsed.flags.port);
      if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port <= 65535)) throw new Usage("--port takes a port number from 0 to 65535.");
      return serve(home, { port, open: !parsed.flags["no-open"], cwd: process.cwd(), round: (now) => round(home, now, scheduleDeps(home)), service: () => serviceInstalled(serviceSetup(home, [])) }, (action) => pageAction(home, action), io);
    }
    case "catalog": {
      const parsed = parseArgs(args, { json: false });
      if (parsed.positionals.length) throw new Usage("sous catalog takes only --json.");
      return catalog(home, cwd, harnessMaker(home), parsed.flags.json === true, io.out);
    }
    case "schedule": {
      const parsed = parseArgs(args, { json: false });
      return schedule(home, parsed.positionals, parsed.flags.json === true, cwd, io.out);
    }
    case "service": {
      const parsed = parseArgs(args, { json: false });
      const [word, ...extra] = parsed.positionals;
      if (extra.length || (word !== "install" && word !== "uninstall" && word !== "status")) throw new Usage("sous service takes install, uninstall or status.");
      const json = parsed.flags.json === true;
      // Only install writes the program. It names the cli's real path, since a global install
      // reaches it through a link that an upgrade can move, and status works while that path is gone.
      if (word === "install") return installService(serviceSetup(home, [process.execPath, ...process.execArgv, realpathSync(process.argv[1]!), "serve", "--no-open"]), json, io.out);
      const setup = serviceSetup(home, []);
      return word === "uninstall" ? uninstallService(setup, json, io.out) : serviceStatus(setup, json, io.out);
    }
    case "skill": {
      const parsed = parseArgs(args, { json: false });
      const [word, ...extra] = parsed.positionals;
      if (extra.length || (word !== "install" && word !== "uninstall" && word !== "status")) throw new Usage("sous skill takes install, uninstall or status.");
      const json = parsed.flags.json === true;
      if (word === "install") return installSkill(json, io.out);
      return word === "uninstall" ? uninstallSkill(json, io.out) : skillStatus(json, io.out);
    }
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
    case "_round": {
      // One round on the given clock, for tests and proof scripts. Its git and hooks never see a member's marker.
      forgetMemberMark();
      for (const id of await round(home, roundTime(args), scheduleDeps(home))) io.out(id);
      return 0;
    }
    default:
      throw new Usage(`Unknown command ${name}. See sous help.`);
  }
}

/** Runs a command and gives its exit code: 2 for a wrong call and 1 for any other problem, with the reason on err. */
async function guarded(io: Io, run: () => number | Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (error) {
    io.err(`sous: ${error instanceof Error ? error.message : String(error)}`);
    return error instanceof Usage ? 2 : 1;
  }
}

/** Does what a button or the box of the page asks, with the code of the command of the same name, and gives what it printed. */
async function pageAction(home: HomePaths, action: PageAction): Promise<Answer> {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = { out: (text) => out.push(text), err: (text) => err.push(text) };
  let run: string | undefined;
  const code = await guarded(io, async () => {
    if (action.act === "join") {
      io.out(await joinFromPage(home, action.run, action.member, action.app));
      return 0;
    }
    if (action.act === "start") {
      run = startFromPage(home, action.request, action.projects).id;
      io.out(`Started run ${run}.`);
      return 0;
    }
    // As sous schedule on and off with --json, so a refusal's lines come back on err.
    if (action.act === "schedule") return scheduleFromPage(home, action, action.projects.map((project) => project.dir), io.out);
    if (action.act === "tell") return tellRun(home, action.run, action.members ?? (action.member === undefined ? undefined : [action.member]), action.text, io);
    return command(action.act, [action.run, ...(action.act === "approve" ? [...(action.member !== undefined ? [action.member] : []), ...(action.note !== undefined ? ["--note", action.note] : [])] : [])], home, io);
  });
  return { code, out: out.join("\n"), err: err.join("\n"), ...(run !== undefined ? { run } : {}) };
}

/** Runs one sous command and gives its exit code. Agents reach for `--help` after a command and for `--version`, so those mean help and version. */
export async function main(argv: string[]): Promise<number> {
  const io: Io = { out: (text) => process.stdout.write(`${text}\n`), err: (text) => process.stderr.write(`${text}\n`) };
  const [first = "help", ...args] = argv;
  const name = first === "--version" ? "version" : args.includes("--help") || args.includes("-h") ? "help" : first;
  return guarded(io, () => {
    pinHome();
    const home = homePaths();
    // A member's process may call only what its sous: line allows, by the first word. The page's actions never come here.
    const member = memberMark();
    limit(first, member, home);
    // The agent that starts and reads runs is the one the skill teaches, so these two say when its copy fell behind.
    if (!member && (name === "run" || name === "status")) {
      const note = staleNote();
      if (note) io.err(note);
    }
    return command(name, args, home, io);
  });
}
