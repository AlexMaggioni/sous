// What a `start` call may do and what a child gets: its session, its grant, its model, the limits a
// start meets, and the message its parent gets when it reports done, fails or asks the person. These
// are the rules of DESIGN "Children". The run's store of child lines (runs/persistence/child-lines.ts)
// keeps the lines the rules read. Nothing here does I/O.

import type { HarnessId } from "@sous-run/harnesses";
import { routeHarness, stepModel } from "../model-routing.js";
import type { ChildLine, SessionRef, StartArgs } from "./calls.js";
import type { SessionGrant } from "./grants.js";
import type { SentMessage } from "./queue.js";
import { defaultGrant } from "./reach.js";
import { WORDS } from "./words.js";

/** The key of the child named `name`. A script label is trimmed, so none starts with a space. */
const childKey = (name: string) => ` child ${name}`;

/**
 * A child's session: the scope of the run its parent runs in, a key made from its name that no
 * script session can have, and its name as its label. A script label is trimmed, so no script
 * session has a key that starts with a space, and the key here does.
 */
export function childRef(scope: string, name: string): SessionRef {
  return { scope, key: childKey(name), label: name };
}

/**
 * A child's grant: the defaults, cut down to what its parent may do. It may `say` to its parent,
 * and to no other session: children do not `say` to each other, and it starts with no children of
 * its own. Its `run` is false when its parent's is, its parent's list when the parent has one, and
 * "any" otherwise. It gets `start` only when its parent's grant says `children: true`, with the
 * parent's limits. It started no run yet.
 */
export function childGrant(parent: SessionGrant, self: SessionRef): SessionGrant {
  const run = parent.run === false || parent.run === "any" ? parent.run : [...parent.run];
  const start = parent.start !== false && parent.start.children ? { ...parent.start } : false;
  return { ...defaultGrant(self), parent: parent.session, run, start };
}

/** What a `start` meets in the run, which the engine gives at each call. */
export interface StartState {
  /** The parent's program. A child runs on it. */
  program: HarnessId;
  /** The model spec the parent runs on, when it names one. */
  model?: string;
  /** How many of this parent's children run now. A child runs from its start until its `done` report or its end, and one that waits for the person runs. */
  running(parent: SessionRef): number;
  /** The line of the child of this name under this parent, matched by the parent's session and the name. */
  lineOf(parent: SessionRef, name: string): ChildLine | undefined;
  /** Whether a session of the run has this name as its label, in any workflow, or another child has it. */
  nameTaken(name: string): boolean;
}

/** What the limits say of a start: launch a child on `model`, give back the child of `line`, or refuse with `code` and the sentence that names why. */
export type StartLimitVerdict =
  | { verdict: "start"; model: string }
  | { verdict: "give-back"; line: ChildLine }
  | { verdict: "refused"; code: "outside_grant" | "name_taken" | "limit"; added: string };

/**
 * The limits a `start` meets, in this order:
 *
 * - With no `start` in the grant it is refused with `outside_grant`.
 * - A name that has a line under this parent gives that child back, whatever the other limits say,
 *   since that start launches nothing.
 * - A name another session of the run has is refused with `name_taken`.
 * - The child's model is the call's, else the grant's, else the parent's, else the parent's
 *   program alone, which runs that program's own default model. A model the parent's program cannot
 *   run, after the run's model routing, is refused with `limit`. So is a call's model that is not
 *   the grant's, the two compared after that routing.
 * - With `max` children of this parent running, it is refused with `limit`.
 *
 * The refusal's sentence goes after the refusal's text. The caller adds the labels in reach.
 */
export function checkStartLimits(grant: SessionGrant, args: StartArgs, state: StartState): StartLimitVerdict {
  const limits = grant.start;
  if (limits === false) return { verdict: "refused", code: "outside_grant", added: WORDS.grant.noStart };
  const line = state.lineOf(grant.session, args.name);
  if (line) return { verdict: "give-back", line };
  if (state.nameTaken(args.name)) return { verdict: "refused", code: "name_taken", added: "" };
  const model = args.model ?? limits.model ?? state.model ?? state.program;
  const runs = onProgram(model, state.program);
  if (runs === undefined) return { verdict: "refused", code: "limit", added: WORDS.grant.otherProgram(model) };
  if (args.model !== undefined && limits.model !== undefined && runs !== onProgram(limits.model, state.program)) {
    return { verdict: "refused", code: "limit", added: WORDS.grant.notModel(args.model, limits.model) };
  }
  if (limits.max !== undefined && state.running(grant.session) >= limits.max) return { verdict: "refused", code: "limit", added: WORDS.grant.overMax(limits.max) };
  return { verdict: "start", model };
}

/**
 * The model `spec` names on `program` after the run's model routing: "" for the program's own
 * default model, and undefined when the spec routes to another program.
 */
function onProgram(spec: string, program: HarnessId): string | undefined {
  return routeHarness(spec) === program ? (stepModel(spec) ?? "") : undefined;
}

/** What a child's parent hears: its done report with its result, its failure or stop with the reason, or its question to the person. */
export type ChildNews = { event: "done"; result?: unknown } | { event: "failed"; reason: string } | { event: "asked" };

/**
 * The message for the parent of the child of `line`, from that child, for its journal row `row`.
 * Its id is keyed by the child and the row, so a replayed row gives the same id and the queue stores
 * it once. A done report gives its result, a failure its reason, and a question a line that says the
 * child waits for the person.
 */
export function childMessage(line: ChildLine, news: ChildNews, row: number): SentMessage {
  const child = childRef(line.parent.scope, line.name);
  const from = { kind: "child" as const, session: child, event: news.event };
  const id = `child:${child.scope}:${line.name}:${row}`;
  if (news.event === "failed") return { id, from, to: [line.parent], text: WORDS.child.failed(news.reason) };
  if (news.event === "asked") return { id, from, to: [line.parent], text: WORDS.child.asked };
  if (news.result === undefined) return { id, from, to: [line.parent], text: WORDS.child.done };
  return { id, from, to: [line.parent], text: WORDS.child.doneWith, result: news.result };
}

/** How a child ended: it failed, it was stopped, or its parent's step ended. A child that reported done has not ended. */
export type ChildEnd = "failed" | "stopped" | "parent_ended";

/**
 * The run's child lines, which the engine hands the core. It keeps them in the files of the run the
 * person started, so nested workflows share one list and the CLI can read it. A child's name is
 * unique in the run, so a name has one line.
 */
export interface ChildStore {
  /** Writes the line, on the disk before it returns, and gives it back. A name that has a line already writes nothing and gives the stored line. */
  write(line: ChildLine): ChildLine;
  /** The line of the child of this name under this parent, matched by the parent's scope and key. */
  lineOf(parent: SessionRef, name: string): ChildLine | undefined;
  /** The line of the child of this name, under any parent. */
  byName(name: string): ChildLine | undefined;
  /** The lines of this parent's children, in the order they were written. */
  of(parent: SessionRef): ChildLine[];
  /** Records that the child of this name ended, once. A later end of the same child writes nothing. */
  ended(name: string, how: ChildEnd): void;
  /** The lines with no end, in the order they were written. */
  open(): ChildLine[];
}
