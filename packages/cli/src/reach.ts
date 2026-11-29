// What a command from inside a step may reach. A step's shell carries SOUS_SESSION_TOKEN. sous
// reads the session's file in the run's records, and checks the command against the session's
// grant before the command runs: its own run and the runs it started are in reach, any other run
// is refused with outside_grant, reading included. On its own run a step reads, claims an item and
// answers, and a pause, resume, rerun or discard of the whole run is refused. The commands that
// change a schedule, a trigger, the daemon, the account or sous itself are refused, and their reads
// stay. sous serve is refused, since it starts a server that never returns to the step. A prefix of a run or question id is read only among the runs in reach, so a refusal never
// names a run out of reach.

import { callerOf, cliReach, Refusal, runQuestions, type CliAct, type HomePaths, type SessionCaller, type WholeRunCommand } from "@sous-run/engine";
import type { Parsed } from "./args.js";

/** A step's session that calls sous, and the runs it may reach: its own first. */
export interface StepReach {
  caller: SessionCaller;
  runs: string[];
}

/** The commands whose first word names a run. */
const ON_RUN = new Set("show log step wait stop tell join inbox".split(" "));
/** The commands that act on a whole run, which a step may do only to a run it started. */
const WHOLE = new Set<string>(["pause", "resume", "rerun", "discard"] satisfies WholeRunCommand[]);
/** The commands whose first word names a question, or a run that asks one thing. */
const ON_QUESTION = new Set(["answer", "approve", "send-back"]);
/** The commands that change every run of the home. */
const ON_HOME = new Set(["prune", "gc"]);
/** Whether a command's first word is one of `words`, or none. */
const firstOf =
  (words: string) =>
  ({ positional: [word] }: Parsed): boolean =>
    word === undefined || words.split(" ").includes(word);
const always = () => true;
/**
 * The commands that write nothing, each with the words it reads with. A sandboxed step's sous runs
 * these in the step's shell, and sends every other command to its run's worker (DESIGN.md
 * "Requests"). `sous schedule list` and `test` remember the project, and `sous trigger test` takes
 * the triggers' lock, so they write.
 */
const WRITES_NOTHING: Readonly<Record<string, (args: Parsed) => boolean>> = {
  show: always,
  log: always,
  step: always,
  wait: always,
  inbox: always,
  status: always,
  list: always,
  agents: always,
  guide: always,
  version: always,
  workflows: ({ positional: [word] }) => word !== "approve",
  trigger: firstOf("list items"),
  daemon: firstOf("status"),
  account: firstOf("list"),
  skill: firstOf("check path"),
  update: ({ flags }) => flags.check === true,
};

/** Whether `command` with `args` writes nothing in sous's home. */
export const writesNothing = (command: string, args: Parsed): boolean => (Object.hasOwn(WRITES_NOTHING, command) ? WRITES_NOTHING[command]!(args) : false);

/** The commands that change what starts runs, or the machine for every run, with what only reads.
 *  A schedule or a trigger starts runs that no session started. The sous skill and hook serve every
 *  session of the machine, and `sous hook` has no read. */
const READS_ONLY: Record<string, (args: Parsed) => boolean> = {
  schedule: firstOf("list test"),
  trigger: firstOf("list items test"),
  daemon: WRITES_NOTHING.daemon!,
  account: WRITES_NOTHING.account!,
  skill: WRITES_NOTHING.skill!,
  hook: ({ positional: [word] }) => word === undefined,
  update: WRITES_NOTHING.update!,
};

/** The session the env's SOUS_SESSION_TOKEN names, or undefined when the env has none. A token
 *  with no file is refused with outside_grant. */
export function stepReach(env: NodeJS.ProcessEnv, paths: HomePaths): StepReach | undefined {
  const token = env.SOUS_SESSION_TOKEN;
  if (!token) return undefined;
  const caller = callerOf(paths, token);
  return { caller, runs: [caller.runId, ...caller.grant.runs] };
}

/** The run in reach that `word` names, by its id or a prefix that only it has. */
const runInReach = (word: string, runs: string[]): string | undefined => {
  if (runs.includes(word)) return word;
  const found = runs.filter((runId) => runId.startsWith(word));
  return found.length === 1 ? found[0] : undefined;
};

/**
 * What a question id names, read only among the runs in reach, so nothing names another run's
 * question: a question in reach whose id is the word or starts with it alone, else a run in reach
 * the word names, else the word as it is, which the rule refuses as a run out of reach.
 */
function questionIn(paths: HomePaths, word: string, runs: string[]): { runId: string; word: string } {
  const questions = runQuestions(paths).filter((question) => runs.includes(question.runId));
  const byPrefix = questions.filter((question) => question.id.startsWith(word));
  const found = questions.find((question) => question.id === word) ?? (byPrefix.length === 1 ? byPrefix[0] : undefined);
  if (found) return { runId: found.runId, word: found.id };
  const owner = runs.find((runId) => word.startsWith(`${runId}--`));
  if (owner) return { runId: owner, word };
  const runId = runInReach(word, runs);
  return runId ? { runId, word: runId } : { runId: word, word };
}

/** The refusal of a command that a step may not run, with what it may do instead. */
function refuse(command: string, why: string, caller: SessionCaller): Refusal {
  return new Refusal("outside_grant", `the session "${caller.session.label}" may not run sous ${command}, since ${why}.`, "Do the work in your own step, or ask the person, who runs sous outside the run.", `sous show ${caller.runId} --json`);
}

/**
 * Refuse `command` with outside_grant when it reaches past the caller's grant. A run or a question
 * named by a prefix becomes its whole id in `args`, so the command acts on the one in reach.
 */
export function checkReach(command: string, args: Parsed, reach: StepReach, paths: HomePaths): void {
  const { caller, runs } = reach;
  if (command === "serve") throw refuse(command, "it starts a server that never returns to the step", caller);
  if (ON_HOME.has(command)) throw refuse(command, `it changes every run of the home, and the session may reach only ${runs.join(", ")}`, caller);
  const reads = READS_ONLY[command];
  if (reads && !reads(args)) throw refuse([command, ...args.positional.slice(0, 1)].join(" "), "it changes what starts runs, or the machine for every run. Its reads stay allowed", caller);
  const word = args.positional[0];
  if (command === "run") return answer(caller, word === undefined ? undefined : { verb: "run", workflow: word });
  if (word === undefined || !(ON_RUN.has(command) || WHOLE.has(command) || ON_QUESTION.has(command))) return;
  const named = ON_QUESTION.has(command) ? questionIn(paths, word, runs) : undefined;
  const runId = named?.runId ?? runInReach(word, runs) ?? word;
  args.positional[0] = named?.word ?? runId;
  const step = typeof args.flags.step === "string" ? [{ label: args.flags.step }] : undefined;
  const act: CliAct = WHOLE.has(command)
    ? { verb: "whole", runId, command: command as WholeRunCommand }
    : command === "stop"
      ? { verb: "stop", runId, ...(step ? { to: step } : {}) }
      : command === "tell" && step
        ? { verb: "tell", runId, to: step }
        : { verb: "use", runId };
  answer(caller, act);
}

/** Throw the rule's refusal of `act`, if it refuses. */
function answer(caller: SessionCaller, act: CliAct | undefined): void {
  if (!act) return;
  const reach = cliReach(caller, act);
  if (!reach.ok) throw new Refusal("outside_grant", reach.message, reach.change, reach.call);
}
