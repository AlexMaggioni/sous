// Starting a run, and starting and stopping its worker. The commands use it, and so does a worker,
// which starts each helper run a member starts.
//
// A run starts in its place: a new worktree branched from the folder it starts from, or that folder
// itself. In a new worktree of a project with an agent named setup, the member setup gets the first
// message, and the start member gets the brief once setup hands to it.
//
// The record and the worker agree under the run's lock. A worker starts only from a record that
// says running, and goes away at once when a stop came first. A stop that finds a live worker
// signals it, and writes stopped itself only while the record still names the worker it ended. A
// resume starts the worker of a run that stopped, failed or was interrupted.

import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { projectHasAgent, resolveTeam } from "./agents.js";
import { Problem } from "./errors.js";
import { ensureHome, personEnv, type HomePaths } from "./home.js";
import { copyInto, createNotes, makePlace, projectCopy, topOf } from "./place.js";
import { applySettings, type Setting } from "./settings.js";
import { shownStatus, starterQuestion, type Shown } from "./show.js";
import {
  alive,
  appendBrief,
  appendMessage,
  appendNote,
  createRun,
  locked,
  newRunId,
  readMembers,
  readRecord,
  runPaths,
  unlessDiscarded,
  updateMember,
  updateRecord,
  type ResolvedAgent,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { setupPrompt } from "./words.js";
import { addSetup, bindInputs, findWorkflow, OVERSEER, parseWorkflow, PERSON, SETUP, type Team } from "./workflow.js";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function signal(target: number, name: NodeJS.Signals): void {
  try {
    process.kill(target, name);
  } catch {
    // It has ended.
  }
}

/**
 * Starts the run's worker, detached, with its output in worker.log. The run counts as running from
 * here, with no end time or reason. A worker that cannot start, such as in a folder that is gone,
 * leaves the run failed with the reason, and this throws it. The worker gets the person's
 * environment, without SOUS_MEMBER and SOUS_RUN_ID, so a run a member starts is not limited by its line.
 */
export function startWorker(run: RunPaths, cwd: string): void {
  locked(run, () => {
    updateRecord(run, (r) => {
      r.status = "running";
      delete r.pid;
      delete r.endedAt;
      delete r.reason;
    });
    const log = openSync(run.workerLog, "a");
    const child = spawn(process.execPath, [...process.execArgv, process.argv[1]!, "_worker", run.id], { cwd, env: personEnv(), detached: true, stdio: ["ignore", log, log] });
    closeSync(log);
    // A spawn that fails says so in an event after this, and gives no pid now.
    child.on("error", () => {});
    if (child.pid === undefined) {
      const reason = `Could not start the run's worker in ${cwd}${existsSync(cwd) ? "" : ", a folder that is gone"}.`;
      updateRecord(run, (r) => Object.assign(r, { status: "failed", endedAt: new Date().toISOString(), reason }));
      throw new Error(reason);
    }
    updateRecord(run, (r) => (r.pid = child.pid));
    child.unref();
  });
}

/**
 * The workflow a name stands for, with its inputs bound, or the problems that keep it from running.
 * Undefined when no file has the name. `on` and `frontmatter` are parseWorkflow's. `fileProblems`
 * are the file's own, without those of binding `given`. `missing` names the required inputs with
 * no value. `name` is parseWorkflow's, also there for a file with problems.
 */
export function loadWorkflow(name: string, given: Record<string, string>, projectDir: string, homeWorkflows: string) {
  const file = findWorkflow(name, projectDir, homeWorkflows);
  if (!file) return undefined;
  const parsed = parseWorkflow(readFileSync(file, "utf8"), file);
  const bound = bindInputs({ name: parsed.name, inputs: parsed.inputs, brief: parsed.workflow?.brief ?? "" }, given);
  return {
    file,
    name: parsed.name,
    workflow: parsed.workflow,
    team: parsed.team,
    on: parsed.on,
    frontmatter: parsed.frontmatter,
    problems: [...parsed.problems, ...bound.problems],
    fileProblems: parsed.problems,
    missing: bound.missing,
    brief: bound.brief,
    inputs: bound.inputs,
  };
}

/** What a run starts with. */
export interface Launch {
  home: HomePaths;
  /** Where agent files, workflows, the project's config and the files to copy come from. */
  projectDir: string;
  /** The folder a new worktree branches from, and the folder of a run that works in place. */
  from: string;
  place: "worktree" | "folder";
  team: Team;
  brief: string;
  inputs: Record<string, string>;
  /** The workflow's files to copy into a new worktree, besides those of the project's config. */
  copy: string[];
  workflow?: RunRecord["workflow"];
  handsOff?: boolean;
  /** The agent of the overseer member to add. */
  overseer?: string;
  envFile?: string;
  parent?: RunRecord["parent"];
  /** The schedule that started the run, when one did. */
  schedule?: RunRecord["schedule"];
  /** The run's id, when the caller picked it. */
  id?: string;
  /** Changes the team once sous has joined it and its agents are known, such as --set does. It may throw. */
  settle?(team: Team, agents: Record<string, ResolvedAgent>): void;
}

/**
 * Adds to the launch's team the members sous adds, setup and the overseer, and resolves each
 * member's agent. Gives the agents, the names added, and whether setup was. A team with a problem
 * throws.
 */
export function addSousMembers(launch: Launch): { agents: Record<string, ResolvedAgent>; added: string[]; setup: boolean } {
  const { projectDir, team } = launch;
  const own = Object.keys(team.members);
  const setup = launch.place === "worktree" && topOf(launch.from) !== undefined && !Object.hasOwn(team.members, SETUP) && projectHasAgent(SETUP, projectDir);
  if (setup) addSetup(team);
  if (launch.overseer !== undefined) {
    if (Object.hasOwn(team.members, OVERSEER)) throw new Error(`The team has a member named ${OVERSEER}, so it cannot have an overseer.`);
    team.members[OVERSEER] = { agent: launch.overseer, fresh: false, to: Object.fromEntries(Object.keys(team.members).map((name) => [name, {}])) };
  }
  const { agents, problems } = resolveTeam(team, projectDir);
  if (problems.length) throw new Problem(`${launch.workflow?.file ?? "The team"}:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  return { agents, added: Object.keys(team.members).filter((name) => !own.includes(name)), setup };
}

/**
 * Makes the run's place, its record, its notes file and its first message, and starts its worker.
 * A problem before the record is written throws and leaves no run.
 */
export function launchRun(launch: Launch): RunPaths {
  const { home, projectDir, team } = launch;
  const copied = [...launch.copy, ...projectCopy(projectDir)];
  const { agents, setup } = addSousMembers(launch);
  launch.settle?.(team, agents);

  ensureHome(home);
  const id = launch.id ?? newRunId();
  const run = runPaths(home, id);
  const made = makePlace(id, launch.from, home.worktrees, launch.place);
  const missing = made.place === "worktree" ? copyInto(projectDir, made.folder, copied) : [];
  const record: RunRecord = { id, status: "running", createdAt: new Date().toISOString(), projectDir, folder: made.folder, place: made.place, inputs: launch.inputs, brief: launch.brief, team, agents };
  if (copied.length) record.copy = [...new Set(copied)];
  if (made.branch) record.branch = made.branch;
  if (launch.workflow) record.workflow = launch.workflow;
  if (launch.handsOff) record.handsOff = true;
  if (launch.overseer !== undefined) record.overseer = OVERSEER;
  if (launch.envFile !== undefined) record.envFile = launch.envFile;
  if (setup) record.setup = true;
  if (launch.parent) record.parent = launch.parent;
  if (launch.schedule) record.schedule = launch.schedule;
  createRun(run, record);
  createNotes(made.folder);
  for (const path of missing) appendNote(run, `The project has no ${path}, so sous did not copy it into the worktree.`);
  if (setup) appendMessage(run, PERSON, SETUP, setupPrompt(team.start));
  else appendBrief(run, record);
  startWorker(run, projectDir);
  return run;
}

/**
 * Ends what a worker that died left: its process group, which holds the programs it started, and
 * the process group of each route's command that ran. `worker` is the worker the caller found
 * dead. When the record names another one by now, a command that ran at the same time started it,
 * and nothing is ended. A run that sous discard deleted meanwhile names nothing to end, since the
 * discard ended it first.
 */
export async function endLeftovers(run: RunPaths, worker: number | undefined): Promise<void> {
  const commands = unlessDiscarded(run, undefined, () =>
    locked(run, () => {
      const record = readRecord(run);
      if (!record || record.pid !== worker) return undefined;
      return Object.entries(readMembers(run)).flatMap(([name, state]) => (state.commandPid === undefined ? [] : [{ name, pid: state.commandPid }]));
    }),
  );
  if (!commands) return;
  const groups = [worker, ...commands.map((command) => command.pid)].filter((pid): pid is number => pid !== undefined);
  for (const pid of groups) signal(-pid, "SIGTERM");
  const end = Date.now() + 3000;
  while (groups.some((pid) => alive(-pid)) && Date.now() < end) await sleep(100);
  for (const pid of groups) signal(-pid, "SIGKILL");
  unlessDiscarded(run, undefined, () => {
    for (const { name, pid } of commands) {
      updateMember(run, name, (s) => {
        if (s.commandPid === pid) delete s.commandPid;
      });
    }
  });
}

/**
 * Writes the run stopped, under the lock, only while its record is as `seen` left it: the same
 * status and the same worker. Gives false when another command changed it meanwhile, sous discard
 * included, so the caller reads the record again.
 */
function stopAsSeen(run: RunPaths, seen: RunRecord, reason: string): boolean {
  return unlessDiscarded(run, false, () =>
    locked(run, () => {
      const now = readRecord(run);
      if (!now || now.status !== seen.status || now.pid !== seen.pid) return false;
      updateRecord(run, (r) => Object.assign(r, { status: "stopped", endedAt: new Date().toISOString(), reason }));
      return true;
    }),
  );
}

/** How long a stop waits for a worker to end on SIGTERM before it kills it. */
const STOP_MS = 10_000;
/** How long a stop waits for a starting worker to have a pid. */
const NO_PID_MS = 5_000;

/**
 * Stops the run and keeps its folder and sessions. A worker that lives gets SIGTERM and writes the
 * stop itself; after 10 seconds it is killed. When a resume starts another worker meanwhile, the
 * stop looks again and signals that one too, so the run never shows stopped with a worker alive.
 * A run that waits gets a reason that names whom it waited for: the person, or for a helper whose
 * question went to its starter, that starter's member.
 */
export async function stopRun(run: RunPaths): Promise<void> {
  const noPidUntil = Date.now() + NO_PID_MS;
  for (;;) {
    // A run that sous discard deleted meanwhile has nothing left to stop.
    const record = readRecord(run);
    if (!record) return;
    const status = shownStatus(record);
    if (status === "waiting") {
      // A helper's question that went to its starter waited for that member, not for the person.
      const waitedFor = starterQuestion(run, record) ? `${record.parent!.member}'s answer` : "the person";
      if (stopAsSeen(run, record, `Stopped while it waited for ${waitedFor}.`)) return;
      continue;
    }
    if (status === "interrupted") {
      await endLeftovers(run, record.pid);
      if (stopAsSeen(run, record, "Stopped after its worker had ended. sous stop ended the programs and commands it left.")) return;
      continue;
    }
    if (status !== "running") return;
    if (record.pid === undefined) {
      // A worker is being started. One that never got a pid is no worker at all.
      if (Date.now() > noPidUntil && stopAsSeen(run, record, "Stopped before its worker started.")) return;
      await sleep(100);
      continue;
    }
    const worker = record.pid;
    signal(worker, "SIGTERM");
    const end = Date.now() + STOP_MS;
    const same = () => {
      const now = readRecord(run);
      return now?.pid === worker && shownStatus(now) === "running";
    };
    while (same() && Date.now() < end) await sleep(100);
    if (!same()) continue;
    signal(worker, "SIGKILL");
    await endLeftovers(run, worker);
    if (stopAsSeen(run, { ...record, pid: worker }, "Stopped by sous stop, which killed the worker after 10 seconds.")) return;
  }
}

/**
 * Resumes one run with the settings, and throws when it cannot go on. The record is read again
 * under the lock: another resume, a tell or a join may have started a worker since the caller
 * looked, and a stop may have stopped the run. Of a stop and a resume at once, the stop wins. With
 * `onlyInterrupted`, as recovery calls it, a run that is not interrupted at either read stays as it is.
 */
export async function resumeOne(run: RunPaths, settings: Setting[], onlyInterrupted = false): Promise<void> {
  const record = readRecord(run)!;
  const status = shownStatus(record);
  const left = (shown: Shown) => new Problem(`Run ${record.id} ${shown === "stopped" ? "was stopped" : `became ${shown}`} meanwhile, so sous left it as it is.`);
  if (status === "done") throw new Problem(`Run ${record.id} is done, so there is nothing to resume.`);
  if (status === "running") throw new Problem(`Run ${record.id} runs already.`);
  if (onlyInterrupted && status !== "interrupted") throw left(status);
  if (status === "interrupted") await endLeftovers(run, record.pid);
  locked(run, () => {
    const again = readRecord(run)!;
    const now = shownStatus(again);
    if (now === "running" || now === "done") throw new Problem(`Run ${record.id} ${now === "done" ? "is done, so there is nothing to resume" : "runs already"}.`);
    if (onlyInterrupted && now !== "interrupted") throw left(now);
    if (again.status !== record.status || again.pid !== record.pid) throw new Problem(`Run ${record.id} became ${now} meanwhile, so sous resume left it as it is. Resume it again to go on.`);
    updateRecord(run, (r) => {
      applySettings(r.team, r.agents, settings);
      delete r.endedAt;
      delete r.reason;
      delete r.limit;
    });
    startWorker(run, record.projectDir);
  });
}
