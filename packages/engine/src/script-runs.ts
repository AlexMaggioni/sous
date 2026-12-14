// The scripts the worker runs (design 5.3, 6.2, 6.4 and 6.9): the project's setup in a new
// worktree, the handoff scripts of a handoff call, and a script step. Each runs from the run's copy
// with its variables. Its process group is on the run's record while it runs, so a stop or a resume
// ends a script that a dead worker left. Each run of a handoff script or a script step goes to the
// entry's scripts.jsonl, and each run of any script to the events, passed or failed. A script that
// a stop cut neither passed nor failed, so nothing records it, and it runs again after a resume.
// A script step's output folder is empty at each start of its command. When the script ends, sous
// moves the files of its output folder into the run's folder, and a declared output it did not
// save, or one against its schema, makes a code 0 a failure (7.2 and 7.4). A script step reads its
// files to read in SOUS_FILES. A step in a helper with a worktree of its own runs its scripts
// there, and the setup runs in a helper's new worktree before the helper starts (8.3), and in a
// parallel step's branch's before the branch starts (8.2).

import type { ScriptEvent } from "@sous-run/sdk";
import { filesToRead } from "./artifacts.js";
import { beginBranch } from "./branches.js";
import { appendScriptRun, saveOut, writeMessage } from "./entries.js";
import { namedSecrets, runEnv, secretsEnv } from "./env.js";
import type { Emit } from "./events.js";
import { personEnv } from "./home.js";
import type { Ctx, Live, Outcome } from "./machine.js";
import type { Script } from "./plan.js";
import type { RunRecord } from "./record.js";
import { changedFrom, inputVariable, makeFolder, outFolder, runScript, scriptLine, scriptName, startOut, type ScriptResult } from "./scripts.js";
import { beginHelper, helperFailed } from "./helpers.js";
import { entryAt, folderOf, frameOf, stepAt, type RunState } from "./state.js";
import { updateRecord, type RunPaths } from "./store.js";
import { outputProblems, type HandoffCheck } from "./tools.js";
import { replies, scriptBlocked, scriptProblems, setupFailed, type FileToRead, type Received } from "./words.js";

/** The person's variables that have a value. */
function baseEnv(): Record<string, string> {
  return Object.fromEntries(Object.entries(personEnv()).filter((pair): pair is [string, string] => pair[1] !== undefined));
}

/**
 * The variables of a script of entry `entry` (6.4): the person's, those of .sous/secrets.env and of
 * the --env-file, the step's named secrets, the inputs, SOUS_RUN_ID, SOUS_ENTRY and SOUS_OUT, and
 * SOUS_ATTACHED, the folder of the files attached to the run's start, when it has any. A later one
 * wins over an earlier one of the same name. It makes the SOUS_OUT folder.
 */
function scriptEnv(record: RunRecord, run: RunPaths, folder: string, entry: string, named: Record<string, string> = {}): Record<string, string> {
  const out = outFolder(folder, record.id, entry);
  makeFolder(out);
  const inputs = Object.fromEntries(Object.entries(record.inputs).map(([name, value]) => [inputVariable(name), value]));
  const attached: Record<string, string> = record.attached?.length ? { SOUS_ATTACHED: run.attached } : {};
  return { ...baseEnv(), ...secretsEnv(record.projectDir), ...runEnv(record), ...named, ...inputs, SOUS_RUN_ID: record.id, SOUS_ENTRY: entry, SOUS_OUT: out, ...attached };
}

/** SOUS_FILES of a script step (6.4): its files to read that have a path, one line each with the name, a tab and the path. */
const filesVariable = (files: FileToRead[]): string => files.flatMap((file) => (file.path ? [`${file.name}\t${file.path}`] : [])).join("\n");

/** The variables of the setup and the teardown (6.9): the person's, those of .sous/secrets.env, and where the run works. */
export function placeEnv(record: RunRecord, folder: string, branch: string | undefined): Record<string, string> {
  return { ...baseEnv(), ...secretsEnv(record.projectDir), SOUS_RUN_ID: record.id, SOUS_PROJECT: record.projectDir, SOUS_FOLDER: folder, SOUS_BRANCH: branch ?? "" };
}

/** Adds the process group of a script that starts to the record, or takes one that ended off it. */
function keepPid(run: RunPaths, pid: number, running: boolean): void {
  updateRecord(run, (record) => {
    const pids = (record.scriptPids ?? []).filter((one) => one !== pid);
    if (running) pids.push(pid);
    if (pids.length) record.scriptPids = pids;
    else delete record.scriptPids;
  });
}

/** A script to run, where, and on what. */
interface Run {
  phase: ScriptEvent["phase"];
  /** The entry it runs for. The setup has none. */
  entry?: string;
  /** The frame of a helper's setup, for its event. */
  frame?: string;
  script: Script;
  cwd: string;
  stdin: string;
  env: Record<string, string>;
  signal: AbortSignal;
}

/** What a script that ran to its end gave, and whether the working folder's file differs from the copy. */
type Ran = ScriptResult & { changed: boolean };

/**
 * Runs a script from the run's copy, with its process group on the record while it runs, and gives
 * what it gave. A script that the signal cut gives undefined.
 */
async function runKept(ctx: Ctx, run: Run): Promise<Ran | undefined> {
  const job = (async () => {
    const line = scriptLine(ctx.run.scripts, run.script);
    let pid: number | undefined;
    try {
      const result = await runScript(line, { cwd: run.cwd, stdin: run.stdin, env: run.env, signal: run.signal, onStart: (started) => keepPid(ctx.run, (pid = started), true) });
      return run.signal.aborted ? undefined : { ...result, command: scriptName(run.script), changed: changedFrom(ctx.run.scripts, run.cwd, run.script) };
    } finally {
      if (pid !== undefined) keepPid(ctx.run, pid, false);
    }
  })();
  ctx.scripts.add(job);
  try {
    return await job;
  } finally {
    ctx.scripts.delete(job);
  }
}

/**
 * Records a run of a script: its line in the entry's scripts.jsonl, and its event, each with the
 * problems of a script step's outputs. The setup has no line.
 */
function recordRun(ctx: Ctx, run: Run, ran: Ran, emit: Emit, problems: string[] = []): void {
  const changed = ran.changed ? { changed: true as const } : {};
  const found = problems.length ? { problems } : {};
  if (run.entry !== undefined && (run.phase === "handoff" || run.phase === "step")) {
    appendScriptRun(ctx.run, run.entry, { phase: run.phase, command: ran.command, code: ran.code, output: ran.output, ms: ran.ms, at: new Date().toISOString(), ...changed, ...found });
  }
  emit({ kind: "script", frame: run.frame ?? (run.entry === undefined ? "" : frameOf(run.entry)), ...(run.entry === undefined ? {} : { entry: run.entry }), phase: run.phase, command: ran.command, code: ran.code, ms: ran.ms, ...changed, ...found });
}

/** True when the run works in a worktree with a setup script that has not passed there yet. */
export const needsSetup = (ctx: Ctx): boolean => ctx.record.place === "worktree" && ctx.record.setup !== undefined && !ctx.state.setup;

/**
 * Runs the project's setup in the run's worktree before any step works there (6.9). Gives a
 * failure with its output, a stop when the signal cut it, or nothing once it passed.
 */
export async function runSetup(ctx: Ctx): Promise<Outcome | undefined> {
  const script: Script = { script: ctx.record.setup!, args: [] };
  const run: Run = { phase: "setup", script, cwd: ctx.record.folder, stdin: "", env: placeEnv(ctx.record, ctx.record.folder, ctx.record.branch), signal: ctx.signal };
  const ran = await runKept(ctx, run);
  if (!ran) return { kind: "stopped" };
  ctx.update((state, emit) => {
    recordRun(ctx, run, ran, emit);
    if (ran.code === 0) state.setup = true;
  });
  return ran.code === 0 ? undefined : { kind: "failed", reason: setupFailed("setup", ctx.record.setup!, ran.code, ran.output) };
}

/**
 * Runs the project's setup in the worktree `worktree` of the frame `path`, then, under the run's
 * lock, gives `after` the failure's words, or none once it passed. A setup that a stop cut changes
 * nothing, and runs again after a resume. So does one that the stop of the helper above its frame
 * cut, through ctx.setups, though nothing starts that frame again.
 */
async function setupIn(ctx: Ctx, path: string, worktree: { folder: string; branch: string }, after: (state: RunState, emit: Emit, failed: string | undefined) => void): Promise<void> {
  const cut = new AbortController();
  ctx.setups.set(path, cut);
  try {
    const script: Script = { script: ctx.record.setup!, args: [] };
    const signal = AbortSignal.any([ctx.signal, cut.signal]);
    const run: Run = { phase: "setup", frame: path, script, cwd: worktree.folder, stdin: "", env: placeEnv(ctx.record, worktree.folder, worktree.branch), signal };
    const ran = await runKept(ctx, run);
    if (!ran) return;
    ctx.update((state, emit) => {
      recordRun(ctx, run, ran, emit);
      after(state, emit, ran.code === 0 ? undefined : setupFailed("setup", ctx.record.setup!, ran.code, ran.output));
    });
  } finally {
    ctx.setups.delete(path);
  }
}

/**
 * Runs the project's setup in the new worktree of the helper whose frame is `path`, then starts the
 * helper. A setup that fails ends the helper, and its starter gets the output as a message.
 */
export const runHelperSetup = (ctx: Ctx, path: string): Promise<void> =>
  setupIn(ctx, path, ctx.state.helpers![path]!.worktree!, (state, emit, failed) => {
    if (state.helpers?.[path]?.waits !== "setup") return;
    if (failed === undefined) beginHelper(state, emit, path);
    else helperFailed(state, emit, path, failed);
  });

/** Runs the project's setup in the new worktree of the parallel step's branch whose frame is `path`, then starts the branch. A setup that fails fails the run. */
export const runBranchSetup = (ctx: Ctx, path: string): Promise<void> =>
  setupIn(ctx, path, ctx.state.branches![path]!.worktree!, (state, _emit, failed) => {
    if (state.branches?.[path]?.waits !== "setup") return;
    if (failed === undefined) beginBranch(state, path);
    else ctx.failure ??= failed;
  });

/** The frame paths of the helpers whose worktree waits for the project's setup. */
export const helperSetups = (state: RunState): string[] => Object.entries(state.helpers ?? {}).flatMap(([path, helper]) => (helper.waits === "setup" && !helper.over ? [path] : []));

/**
 * The check of a handoff that runs the step's handoff scripts in order (5.3, check 8). The first
 * that fails refuses the handoff with its output. A script that a stop or a cut of the turn ended
 * refuses it with no record, since the turn has ended.
 */
export function handoffScripts(ctx: Ctx, key: string, live: Live | undefined): HandoffCheck {
  return async (call) => {
    const signal = live ? AbortSignal.any([ctx.signal, live.cut.signal]) : ctx.signal;
    for (const script of call.step.handoff) {
      const run: Run = { phase: "handoff", entry: key, script, cwd: call.folder, stdin: call.message as string, env: scriptEnv(ctx.record, ctx.run, call.folder, key), signal };
      const ran = await runKept(ctx, run);
      if (!ran) return { reply: replies.noTurn() };
      ctx.update((_state, emit) => recordRun(ctx, run, ran, emit));
      const changed = ran.changed && "script" in script ? script.script : undefined;
      if (ran.code !== 0) return { reply: replies.scriptFailed(ran.command, ran.code, ran.output, changed), why: "script" };
    }
    return undefined;
  };
}

/** What a script step reads on stdin: the message its entry received (6.4). */
function stdinOf(received: Received | undefined): string {
  if (received?.kind === "handoff" || received?.kind === "workflow" || received?.kind === "parallel" || received?.kind === "helper") return received.message;
  if (received?.kind === "script") return received.output;
  return received?.note ?? "";
}

/**
 * Runs the script of a script step's entry (6.2), with its files to read in SOUS_FILES. Each start
 * makes the output folder empty first, also a run again after a stop or a block (decision 74). Code
 * 0 with every declared output saved and matching its schema takes the step's exit. Another code,
 * or a problem with an output, takes on_fail, and with no on_fail the entry blocks the run until a
 * resume runs it again. The output is the entry's message, the problems go before it in the next
 * entry's note, and the files of the output folder go to the entry's out/ folder. A script that a
 * stop cut changes nothing else.
 */
export async function runScriptStep(ctx: Ctx, key: string): Promise<void> {
  const entry = entryAt(ctx.state, key)!;
  const step = stepAt(ctx.plan, key);
  if (step?.kind !== "script") throw new Error(`The plan has no script step ${key}.`);
  const folder = folderOf(ctx.record.folder, ctx.state, key);
  startOut(folder, ctx.record.id, key);
  // The named secrets come after the person's variables and the env file's, and sous's own variables after them (triggers design 8.4).
  const named = namedSecrets(ctx.home.secrets, step.secrets ?? []);
  const env = { ...scriptEnv(ctx.record, ctx.run, folder, key, named), SOUS_FILES: filesVariable(filesToRead(ctx.run, ctx.plan, key)) };
  const run: Run = { phase: "step", entry: key, script: step.command, cwd: folder, stdin: stdinOf(entry.received), env, signal: ctx.signal };
  const ran = await runKept(ctx, run);
  if (!ran) return;
  const out = outFolder(folder, ctx.record.id, key);
  const problems = ran.code === 0 ? outputProblems(step.outputs, out) : [];
  ctx.update((state: RunState, emit) => {
    recordRun(ctx, run, ran, emit, problems);
    const current = entryAt(state, key);
    if (!current) return;
    saveOut(ctx.run, key, out);
    const passed = ran.code === 0 && !problems.length;
    const exit = passed ? step.exits[0]! : step.onFail === undefined ? undefined : { name: "on_fail", to: step.onFail };
    if (!exit) {
      current.blocked = problems.length ? scriptProblems(step.id, problems) : scriptBlocked(step.id, ran.code);
      return;
    }
    current.handed = { exit: exit.name, to: exit.to, message: ran.output, code: ran.code, ...(problems.length ? { problems } : {}) };
    writeMessage(ctx.run, key, ran.output);
  });
}
