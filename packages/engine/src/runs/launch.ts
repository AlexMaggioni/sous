// Start a run: find the workflow, check its inputs, make its place, write its record, and
// start its worker through a launcher. Used by `sous run`, `sous rerun` and the schedules.

import { spawn } from "node:child_process";
import { openSync, closeSync } from "node:fs";
import { generateRunId } from "./persistence/run-persistence.js";
import { resolveWorkflow } from "../workflows/dir.js";
import { checkInputs } from "../workflows/meta.js";
import { makePlace, preparePlace, type PreparedPlace } from "../places/places.js";
import type { SessionRef } from "../protocol/calls.js";
import { loadConfig, rememberProject, type HomePaths, type OrcConfig, type Place } from "./home.js";
import { accountsForRun } from "../accounts.js";
import { bootId } from "../process-alive.js";
import { loadRecord, noteRerun, saveRecord, updateRecord, type RunRecord } from "./records.js";
import { logFile } from "./store.js";
import type { Priority } from "./slots.js";
import { Refusal } from "./refusal.js";
import { recordAction, type Who } from "./actions.js";
import { recordAndTell, type Tell } from "./notify.js";
import { letAgentAnswerBy, mayStart } from "./consent.js";
import { needApproval } from "./approval-check.js";
import { workflowHash } from "./approvals.js";
import { checkEventStart, claimsHeldBy, joinClaim, joinHeldClaims, refuseAgentAnswers, refuseOtherStarters } from "./triggers/start.js";

export interface CreateRunRequest {
  /** The run id a trigger's claim holds. Every other start gets a new one. */
  runId?: string;
  workflow: string;
  projectDir: string;
  inputs: Record<string, unknown>;
  place?: Place;
  priority?: Priority;
  origin?: RunRecord["origin"];
  schedule?: string;
  overrides?: Record<string, Record<string, unknown>>;
  defaultModel?: string;
  concurrency?: number;
  /** --budget: the most tokens one go of the run may spend. Default: the config's budgetTokens, else none. */
  budget?: number;
  rerunOf?: string;
  /** Reuse the results of this run's steps that did not change. The new run works in its place. */
  reuseFrom?: RunRecord;
  /** The run whose agent asks for this one, when an agent starts it. */
  startedByRun?: string;
  /** The session of that run whose step starts this one, so the step reaches it at once. */
  startedBySession?: SessionRef;
  /** Set when a Claude Code session starts the run. Its Claude Code steps then use that session's login. */
  caller?: boolean;
  /** Who starts the run. A start is recorded as run, or rerun with rerunOf. A dry run records nothing. */
  who: Who;
  /** The command the person types to start the run, for a refusal. Default: sous run and the workflow. */
  command?: string;
  /** --let-agent-answer: agents may answer the run's people questions. Only the person sets it. */
  letAgentAnswer?: boolean;
  /** How the notice of a --let-agent-answer passed on by an agent reaches the person. Default: a macOS notice. */
  tell?: Tell;
}

export class InputProblems extends Error {
  constructor(readonly workflow: string, readonly problems: string[]) {
    super(`${workflow} cannot start:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
}

/** Check the request and write the run's record. Nothing runs yet. */
export function createRun(paths: HomePaths, request: CreateRunRequest): RunRecord {
  const resolved = resolveWorkflow(paths, request.projectDir, request.workflow);
  // A rerun of a run an outside event started goes through the claim of its item too, even when
  // the workflow has no meta.on now. So does a trigger's start, whose claim may have waited while
  // the person took meta.on out of the file.
  const eventRules =
    request.origin !== "check" && (!!resolved.extras.on || request.who.through.kind === "trigger" || (request.rerunOf !== undefined && !!loadRecord(paths, request.rerunOf)?.event));
  if (eventRules) refuseOtherStarters(request.who, resolved.name);
  const checked = checkInputs(resolved.extras, request.inputs);
  const args = checked.args;
  const problems = [...(resolved.extras.metaProblems ?? []), ...checked.problems];
  // A problem in the workflow's own meta is no wrong input, so the file must change.
  if (resolved.extras.metaProblems?.length) {
    const message = new InputProblems(resolved.name, problems).message;
    throw new Refusal("workflow_invalid", message, `Fix the workflow file ${resolved.file}.`, `sous check ${resolved.name} --json`);
  }
  if (problems.length) throw new InputProblems(resolved.name, problems);
  mayStart(resolved, request.who, request.command ?? `sous run ${resolved.name}`);
  if (request.runId !== undefined && (request.who.through.kind !== "trigger" || loadRecord(paths, request.runId))) {
    throw new Error(`a start gives its own run id only for a trigger's claim, and only once: ${request.runId}`);
  }
  // A workflow with meta.on starts only with an event, through the claim of its item. A dry run
  // claims nothing.
  const eventStart = eventRules ? checkEventStart(paths, args, request.who, request.runId, resolved.name) : undefined;
  if (eventStart && "problem" in eventStart) throw new InputProblems(resolved.name, [eventStart.problem]);
  refuseAgentAnswers(resolved.name, !!eventStart, !!request.letAgentAnswer);
  const letAgentAnswer = request.letAgentAnswer ? letAgentAnswerBy(request.who, request.command ?? `sous run ${resolved.name} --let-agent-answer`, new Date()) : undefined;
  // A person's start makes its project known before the check, so a first use there seeds its
  // workflows. Another start makes it known only once the record is written, so each start calls
  // rememberProject once. A dry run runs no step for real, so it needs no yes and gives none.
  const person = request.who.through.kind === "person";
  if (person) rememberProject(paths, request.projectDir);
  if (request.origin !== "check") needApproval(paths, request.projectDir, resolved, request.who);
  const config = loadConfig(paths);
  const budget = request.budget ?? configBudget(paths, config, request.command ?? `sous run ${resolved.name}`);
  const runId = request.runId ?? generateRunId();
  const reuse = request.reuseFrom;
  // A rerun works on the items its run claimed. Only the person moves an item to a new run, and a
  // rerun that reuses the claim step would hold it with no claim at all.
  const held = request.rerunOf && request.origin !== "check" ? claimsHeldBy(paths, request.rerunOf) : [];
  if (held.length && reuse && !person) {
    throw new Refusal("item_taken", `${request.rerunOf} holds ${held.join(", ")}, and only the person moves an item to a new run`, "Ask the person to rerun it, or rerun it without --reuse so its claim step asks again.", null);
  }
  // A run that reuses another's results needs that run's files too, so it works where it did. Its
  // worktree's folder went when that run ended, so sous makes it again from the branch.
  const place = reuse ? reuse.place : (request.place ?? resolved.extras.place ?? config.defaultPlace);
  if (eventStart && place === "folder") {
    throw new Refusal("workflow_invalid", `${resolved.name} works in the project folder, and a run an outside event starts never does`, `Set place: "worktree" or place: "none" in the meta of ${resolved.file}.`, null);
  }
  const prepared = reuse ? reusedPlace(reuse) : preparePlace(paths, place, runId, request.projectDir);
  // Everything that can still fail comes before the claim is joined, so a refusal leaves the claim as it was.
  const accounts = accountsForRun(paths, process.env, { caller: request.caller, parentRunId: request.startedByRun });
  const event = eventStart ? joinClaim(paths, eventStart.event, request.who, runId, resolved.name) : undefined;
  if (held.length && person) joinHeldClaims(paths, held, request.rerunOf!, runId, request.who);
  // The run the person reran may still resume. It no longer claims an item, since the rerun does.
  if (request.rerunOf && person && request.origin !== "check") noteRerun(paths, request.rerunOf, runId);
  const record: RunRecord = {
    runId,
    workflow: resolved.name,
    file: resolved.file,
    args: eventStart ? { ...args, event: eventStart.event } : args,
    place,
    cwd: prepared.cwd,
    projectDir: request.projectDir,
    ...(prepared.worktree ? { worktree: prepared.worktree, branch: prepared.branch } : {}),
    priority: request.priority ?? "user",
    origin: request.origin ?? "cli",
    ...(request.schedule ? { schedule: request.schedule } : {}),
    ...(event ? { event } : {}),
    createdAt: new Date().toISOString(),
    ...(request.overrides && Object.keys(request.overrides).length ? { overrides: request.overrides } : {}),
    ...(request.defaultModel ? { defaultModel: request.defaultModel } : {}),
    ...((request.concurrency ?? resolved.extras.concurrency) ? { concurrency: request.concurrency ?? resolved.extras.concurrency } : {}),
    ...(resolved.extras.timeout ? { timeout: resolved.extras.timeout } : {}),
    ...(budget ? { budget } : {}),
    ...(request.rerunOf ? { rerunOf: request.rerunOf } : {}),
    ...(reuse ? { reuseFrom: reuse.runId } : {}),
    ...(request.startedByRun ? { startedByRun: request.startedByRun } : {}),
    ...(request.startedBySession ? { startedBySession: request.startedBySession } : {}),
    through: request.who.through,
    ...(letAgentAnswer ? { letAgentAnswer } : {}),
    workflowHash: workflowHash(resolved.script),
    accounts,
  };
  saveRecord(paths, record);
  if (!person) rememberProject(paths, request.projectDir);
  if (record.origin !== "check") recordAction(paths, { act: request.rerunOf ? "rerun" : "run", ...request.who, runId, workflow: resolved.name, ...(budget ? { budget } : {}) });
  if (letAgentAnswer && record.origin !== "check") recordAndTell(paths, { act: "let-agent-answer", ...request.who, runId, workflow: resolved.name }, request.tell);
  return record;
}

/** The config's budgetTokens, refused when it is not a whole number of tokens above 0. The
 *  refusal's call is the command with a --budget, which wins over the config. */
/** The place of the run a rerun reuses, its worktree's folder made again from its branch. */
function reusedPlace(reuse: RunRecord): PreparedPlace {
  const planned = { cwd: reuse.cwd, ...(reuse.worktree ? { worktree: reuse.worktree, branch: reuse.branch } : {}) };
  makePlace(reuse.projectDir, planned);
  return planned;
}

function configBudget(paths: HomePaths, config: OrcConfig, command: string): number | undefined {
  const budget: unknown = config.budgetTokens;
  if (budget === undefined || (Number.isSafeInteger(budget) && (budget as number) > 0)) return budget as number | undefined;
  const split = command.indexOf(" -- ");
  const flags = /(^| )--json( |$)/.test(command) ? " --budget 100000" : " --budget 100000 --json";
  const call = split === -1 ? `${command}${flags}` : `${command.slice(0, split)}${flags}${command.slice(split)}`;
  throw new Refusal(
    "broken_record",
    `budgetTokens in ${paths.config} is ${JSON.stringify(budget)}, not a number of tokens above 0`,
    `Set budgetTokens in ${paths.config} to a whole number above 0, or remove it. A --budget on the command wins over it.`,
    call,
  );
}

/**
 * Starts the worker of a run whose record is written. The worker notes its process in the
 * record. sous starts it as a process of its own with workerProcess. Tests pass their own.
 */
export type Launcher = (paths: HomePaths, runId: string, mode: "start" | "resume") => void;

/** The worker as a process of its own, in the background, as sous starts it. `cliFile` gives sous's
 *  built cli.js. It is read only when a worker starts. */
export function workerProcess(cliFile: () => string): Launcher {
  return (paths, runId, mode) => updateRecord(paths, runId, { pid: spawnWorker(paths, cliFile(), runId, mode), boot: bootId(), pauseFile: true });
}

/** Start the run's worker in the background. Its output goes to logs/<run id>.log. It gets no
 *  session token, run id or sandbox marker, even when a step's sous starts it: sous _worker
 *  refuses a step's token, and its own steps each get their own. */
function spawnWorker(paths: HomePaths, cliFile: string, runId: string, mode: "start" | "resume"): number {
  const out = openSync(logFile(paths, runId), "a");
  try {
    const child = spawn(process.execPath, [cliFile, "_worker", runId, mode], {
      detached: true,
      stdio: ["ignore", out, out],
      env: { ...withoutStep(process.env), SOUS_HOME: paths.home },
    });
    child.unref();
    return child.pid!;
  } finally {
    closeSync(out);
  }
}

/** `env` less what a step's shell adds: its session token, its run id and its sandbox marker. */
function withoutStep(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { SOUS_SESSION_TOKEN: _token, SOUS_RUN_ID: _run, SOUS_SANDBOXED: _sandboxed, ...rest } = env;
  return rest;
}
