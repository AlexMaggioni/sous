// sous run, rerun and resume: the commands that start a worker.

import { isPlace, rerunRun, resumeRun, resumeWithNote, startRun, word, type Place, type Refusal, type SessionCaller } from "@sous-run/engine";
import { parseSets, str, Usage, type Parsed } from "../args.js";
import { reply, type Next, type Reply } from "../reply.js";
import { atProject, needRun, projectDir, startedOrWait, wholeFlag, withEvent } from "./common.js";
import { stateNext } from "./control.js";
import type { Ctx } from "./index.js";

/** The run whose step calls, from who is calling. */
const byRun = (ctx: Ctx): string | undefined => (ctx.who.through.kind === "run" ? ctx.who.through.runId : undefined);

/** The run and the session that start a run from inside a step. A step's session token names
 *  both, so the session reaches the new run at once. */
function fromStep(ctx: Ctx): { startedByRun?: string; startedBySession?: SessionCaller["session"] } {
  const runId = ctx.reach?.caller.runId ?? byRun(ctx);
  return runId ? { startedByRun: runId, ...(ctx.reach ? { startedBySession: ctx.reach.caller.session } : {}) } : {};
}

/** A Claude Code session calls. A Codex session needs no flag: the run inherits the caller's
 *  environment, and with it Codex's own account folder. */
const byClaude = (ctx: Ctx): boolean => ctx.who.through.kind === "agent" && ctx.who.through.program === "claude";

/** The --set values of the command line. */
const sets = (args: Parsed): string[] => (Array.isArray(args.flags.set) ? args.flags.set : []);

/** The --budget of the command line: a whole number of tokens above 0, or none. A bad one is
 *  refused before any worker starts, with the same command and a budget that works. */
function budgetOf(args: Parsed, ctx: Ctx): { budget?: number } {
  try {
    const tokens = wholeFlag(args, "budget", 1);
    return tokens === undefined ? {} : { budget: tokens };
  } catch (failure) {
    if (!(failure instanceof Usage)) throw failure;
    const fixed = ctx.command.replace(/--budget(=| )('(?:[^']|'\\'')*'|\S+)/, "--budget 100000");
    const split = fixed.indexOf(" -- ");
    const json = /(^| )--json( |$)/.test(split === -1 ? fixed : fixed.slice(0, split)) ? "" : " --json";
    const call = split === -1 ? `${fixed}${json}` : `${fixed.slice(0, split)}${json}${fixed.slice(split)}`;
    const change = "Give --budget a whole number of tokens above 0, such as 100000, or leave it out for no budget.";
    throw new Usage(failure.message, "bad_argument", change, call);
  }
}

export async function cmdRun(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const paths = ctx.paths;
  const dir = projectDir(args);
  const workflow = args.positional[0];
  if (!workflow) throw new Usage("sous run <workflow> [--name value ...]");
  if (args.positional.length > 1) throw new Usage(`give inputs as --name value. Extra words: ${args.positional.slice(1).join(" ")}`);
  const place = str(args.flags.place);
  if (place !== undefined && !isPlace(place)) throw new Usage(`--place is worktree, folder or none, got "${place}"`);
  const concurrency = str(args.flags.concurrency);
  const budget = budgetOf(args, ctx);
  const { inputs, notes } = await withEvent(ctx, dir, workflow, args.inputs, false);
  const record = startRun(paths, ctx.launch, {
    workflow,
    projectDir: dir,
    inputs,
    ...(place ? { place: place as Place } : {}),
    ...(sets(args).length ? { overrides: parseSets(sets(args)) } : {}),
    ...(str(args.flags.model) ? { defaultModel: str(args.flags.model)! } : {}),
    ...(concurrency ? { concurrency: Number(concurrency) } : {}),
    ...budget,
    // An agent in a run starts workflows through this command too. Its shell carries the run's id.
    ...(fromStep(ctx).startedByRun ? { ...fromStep(ctx), origin: "agent" as const } : {}),
    // A run a Claude Code session starts uses its login.
    caller: byClaude(ctx),
    who: ctx.who,
    command: ctx.command,
    ...(args.flags["let-agent-answer"] ? { letAgentAnswer: true } : {}),
  });
  const started = await startedOrWait(ctx, record, "start", args);
  return { ...started, notes: [...notes, ...started.notes] };
}

export async function cmdResume(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const paths = ctx.paths;
  const run = needRun(paths, args.positional[0]);
  const text = str(args.flags.note);
  const step = str(args.flags.step);
  if (text !== undefined && text.trim() === "") {
    throw new Usage("--note needs a message", "bad_argument", `Give the message after --note, as in sous resume ${run.runId} --note "...". To resume with no note, leave out --note.`, `sous resume ${run.runId} --json`);
  }
  if (step !== undefined && text === undefined) {
    const change = `Add --note with the message for the step, as in sous resume ${run.runId} --note "..." --step ${word(step)}. To resume with no note, leave out --step.`;
    throw new Usage("--step names the step a note goes to, so it needs --note", "bad_argument", change, `sous resume ${run.runId} --json`);
  }
  // The calls this command gives keep the note, so it never gets lost on the way.
  const keep = text === undefined ? "" : ` --note ${word(text)}${step === undefined ? "" : ` --step ${word(step)}`}`;
  // A run that cannot resume says so before this usage error. resumeRun refuses it.
  if (args.flags.latest && args.flags.same && run.resume.ok) {
    throw new Usage("--latest or --same, not both", "bad_argument", "Keep one: --latest takes the new version, --same goes on with the version the run started with.", `sous resume ${run.runId} --same${keep} --json`);
  }
  const choice = args.flags.latest ? ("latest" as const) : args.flags.same ? ("same" as const) : undefined;
  const options = { choice, ...budgetOf(args, ctx), ...(args.flags["let-agent-answer"] ? { letAgentAnswer: { command: ctx.command } } : {}) };
  const note = text === undefined ? undefined : { text, ...(step === undefined ? {} : { step }) };
  const resumed = note ? resumeWithNote(paths, ctx.launch, run.runId, ctx.who, { ...options, note }) : { ...resumeRun(paths, ctx.launch, run.runId, ctx.who, options), notes: [] };
  if ("mustChoose" in resumed) throw mustChoose(run.runId, run.record.projectDir, keep, resumed);
  if ("wrongState" in resumed) {
    const { runId, status } = resumed.view;
    const tell = "tell" in resumed && resumed.tell ? [{ call: resumed.tell, does: "gives the note to the running step" }] : [];
    return reply({ runId, status }, { notes: [resumed.message, ...resumed.notes], next: [...tell, ...stateNext(resumed.view)] });
  }
  const started = await startedOrWait(ctx, resumed.resumed, "resume", args);
  started.notes.unshift(...resumed.notes);
  return started;
}

/**
 * The usage error of a resume whose workflow changed and that chose no version. Its calls come in
 * the order to try them, and none is refused in turn. --latest comes first, since after an edit
 * the new version is what the caller wants. When this caller's --latest would be refused, such as
 * an agent's before the person approved the new text, the refusal's own call takes its place, so
 * the caller shows the person the diff. --same comes last.
 */
function mustChoose(runId: string, project: string, keep: string, resumed: { message: string; refused?: Refusal; broken?: string }): Usage {
  const latest: Next = { call: `sous resume ${runId} --latest${keep} --json`, does: "take the new version, and the finished steps that match stay done" };
  const same: Next = { call: `sous resume ${runId} --same${keep} --json`, does: "go on with the version the run started with" };
  const { refused, broken } = resumed;
  // A new text that does not load stops --latest, and sous check on it, until the file is fixed.
  if (broken) {
    const change = `Fix the workflow file, then ${latest.call} takes the new version. Or ${same.call} goes on with the version the run started with.`;
    return new Usage(`${resumed.message} ${broken}`, "bad_argument", change, same.call, [same]);
  }
  if (!refused) {
    const change = "Add --latest to take the new version, or --same to go on with the version the run started with.";
    return new Usage(resumed.message, "bad_argument", change, latest.call, [latest, same]);
  }
  const diff: Next = { call: atProject(refused.call!, project), does: "what changed since the person's yes, to show them before they approve it" };
  const change = `${refused.change} Then ${latest.call} takes the new version. Or ${same.call} goes on with the version the run started with.`;
  return new Usage(`${resumed.message} ${refused.message}`, "bad_argument", change, diff.call, [diff, same]);
}

export async function cmdRerun(args: Parsed, ctx: Ctx): Promise<Reply<object>> {
  const paths = ctx.paths;
  const run = needRun(paths, args.positional[0]);
  const place = str(args.flags.place) ?? run.record.place;
  if (!isPlace(place)) throw new Usage(`--place is worktree, folder or none, got "${place}"`);
  const reuse = Boolean(args.flags.reuse);
  // A run that cannot be reused says so before this usage error. rerunRun refuses it.
  if (reuse && args.flags.place && run.reuse.ok) throw new Usage("--reuse works where the earlier run worked, so it takes no --place");
  const budget = budgetOf(args, ctx);
  const record = rerunRun(paths, ctx.launch, run.runId, {
    place,
    reuse,
    ...budget,
    inputs: args.inputs,
    ...(sets(args).length ? { overrides: parseSets(sets(args)) } : {}),
    ...(str(args.flags.model) !== undefined ? { defaultModel: str(args.flags.model)! } : {}),
    ...fromStep(ctx),
    caller: byClaude(ctx),
    who: ctx.who,
    command: ctx.command,
    ...(args.flags["let-agent-answer"] ? { letAgentAnswer: true } : {}),
  });
  return startedOrWait(ctx, record, "start", args);
}
