// The tools of the server sous (design 5.3, 5.4 and 8.3): their schemas, which every session gets,
// and the checks a handoff call goes through. The checks are one ordered list, and the first one
// that refuses gives the reply. Missing outputs and JSON outputs against their schemas (7.4) come
// after the exit, each check naming every output that fails it, and the worker adds the handoff
// scripts at the end. A script step that exits 0 gets the same two checks, as a sentence per
// problem.

import type { RefusedEvent } from "@sous-run/sdk";
import { jsonProblems } from "./json-schema.js";
import type { AgentStep, Exit, Output } from "./plan.js";
import { hasOut, readOut } from "./scripts.js";
import { notMatching, notSaved, replies, type Reply } from "./words.js";

const HANDOFF_TOOL = {
  name: "handoff",
  description:
    "Leave this step. Call it once, when the step's work is done and its files are saved, then end your turn. The text of your turn is not passed on: the message is all the next step gets, with the files you saved.",
  inputSchema: {
    type: "object",
    properties: {
      message: { type: "string", description: "What the next step needs to do its part." },
      to: { type: "string", description: "The exit to take, by its name. Leave it out when the step has one exit." },
    },
    required: ["message"],
    additionalProperties: false,
  },
};

const ASK_TOOL = {
  name: "ask",
  description: "Ask the person who started the run a question, then end your turn. The answer comes as your next message. Ask only what you cannot decide yourself.",
  inputSchema: {
    type: "object",
    properties: { question: { type: "string", description: "The question, with what the person needs to answer it." } },
    required: ["question"],
    additionalProperties: false,
  },
};

const START_TOOL = {
  name: "start",
  description:
    "Start a helper: a plain session, an agent, a saved workflow, or a workflow file you wrote for this task. It answers at once with the helper's name, and the helper works on its own meanwhile. Its result, its failure and its questions come to you as messages from it. To wait for them, end your turn without a handoff. Your next turn starts when one comes. A handoff stops the helpers that still work.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "A saved workflow, an agent, the path of a workflow file that ends in .yaml or .yml, or a name of your choosing for a plain session." },
      prompt: { type: "string", description: "The helper's task, with all it needs to know and what to send back. A workflow's first step receives it as its message, and a workflow may go without." },
      inputs: { type: "object", additionalProperties: { type: "string" }, description: 'A workflow\'s inputs, such as {"ticket": "TK-142"}.' },
      set: {
        type: "array",
        items: { type: "string" },
        description: "Settings, each as <step>.<key>=<value> for one step of a workflow, or <key>=<value> for every step of the helper. The keys are model, effort and harness, and harness is claude or codex. sous catalog lists the models and efforts each harness offers.",
      },
      place: {
        type: "string",
        enum: ["worktree", "folder"],
        description: "worktree gives the helper a new git worktree and branch made from your last commit. folder is your own folder. Left out, the helper shares your folder.",
      },
      why: { type: "string", description: "One line for the person: why this helper, and why this shape." },
    },
    required: ["name"],
    additionalProperties: false,
  },
};

const TELL_TOOL = {
  name: "tell",
  description: "Write to a helper you started: the answer to its question, or more of its task. It reaches the helper's running turn, or comes as its next message.",
  inputSchema: {
    type: "object",
    properties: {
      helper: { type: "string", description: "The helper's name, as start answered it." },
      message: { type: "string", description: "What the helper needs." },
    },
    required: ["helper", "message"],
    additionalProperties: false,
  },
};

/** The tools every session gets, in the order tools/list gives them. */
export const TOOLS = [HANDOFF_TOOL, ASK_TOOL, START_TOOL, TELL_TOOL];

/** A handoff call as the checks see it. */
export interface HandoffCall {
  step: AgentStep;
  /** The entry's path. */
  entry: string;
  /** The folder the entry works in. */
  folder: string;
  /** The entry's output folder (7.2). */
  out: string;
  /** The arguments as the program sent them. */
  message: unknown;
  to: unknown;
  /** What the turn is doing: whether a turn of the entry runs, it handed off already, or another call is being checked. */
  live: { turn: boolean; handed: boolean; checking: boolean };
  /** The exit the call takes, once the exit check has found it. */
  exit?: Exit;
}

/** A refusal: the reply, and the reason a refused event records, for the refusals the run's events keep. */
export interface Refusal {
  reply: Reply;
  why?: RefusedEvent["why"];
}

/** One check of a handoff call. It gives a refusal, or nothing when the call passes. */
export type HandoffCheck = (call: HandoffCall) => Refusal | undefined | Promise<Refusal | undefined>;

/** The checks of a handoff call that need no run, in order (5.3). The worker adds the handoff scripts at the end. The first refusal is the reply. */
export const HANDOFF_CHECKS: HandoffCheck[] = [
  (call) => (call.live.turn ? undefined : { reply: replies.noTurn() }),
  (call) => (call.live.handed ? { reply: replies.handedAlready() } : undefined),
  (call) => (call.live.checking ? { reply: replies.checking() } : undefined),
  (call) => (typeof call.message === "string" && call.message.trim() ? undefined : { reply: replies.emptyMessage() }),
  (call) => {
    const exits = call.step.exits;
    if (exits.length === 1) {
      call.exit = exits[0];
      return undefined;
    }
    if (typeof call.to !== "string" || !call.to.trim()) return { reply: replies.nameExit(exits), why: "exit" };
    call.exit = exits.find((exit) => exit.name === call.to);
    return call.exit ? undefined : { reply: replies.noExit(call.to, exits), why: "exit" };
  },
  (call) => {
    const missing = call.step.outputs.filter((output) => !hasOut(call.out, output.file)).map((output) => output.file);
    return missing.length ? { reply: replies.missingOutput(missing, call.out), why: "outputs" } : undefined;
  },
  (call) => {
    const bad = call.step.outputs.flatMap((output) => {
      const errors = output.schema ? jsonProblems(readOut(call.out, output.file) ?? "", output.schema) : [];
      return errors.length ? [{ file: output.file, errors }] : [];
    });
    return bad.length ? { reply: replies.badOutput(bad), why: "schema" } : undefined;
  },
];

/**
 * Checks 6 and 7 for a script step that exited 0 (7.4): a sentence per declared output that is not
 * in the output folder `out`, or that does not match its schema.
 */
export function outputProblems(outputs: Output[], out: string): string[] {
  return outputs.flatMap((output) => {
    if (!hasOut(out, output.file)) return [notSaved(output.file)];
    const errors = output.schema ? jsonProblems(readOut(out, output.file) ?? "", output.schema) : [];
    return errors.length ? [notMatching(output.file, errors)] : [];
  });
}

/**
 * Runs the checks in order, and gives the first refusal. While a check that returns a promise
 * runs, live.checking is true, so a second call is refused. A turn that ended meanwhile refuses
 * the call, since nothing would read its reply.
 */
export async function checkHandoff(call: HandoffCall, checks: readonly HandoffCheck[] = HANDOFF_CHECKS): Promise<Refusal | undefined> {
  let waited = false;
  try {
    for (const check of checks) {
      const result = check(call);
      if (!(result instanceof Promise)) {
        if (result) return result;
        continue;
      }
      waited = true;
      call.live.checking = true;
      const refusal = await result;
      if (refusal) return refusal;
    }
  } finally {
    if (waited) call.live.checking = false;
  }
  return waited && !call.live.turn ? { reply: replies.noTurn() } : undefined;
}
