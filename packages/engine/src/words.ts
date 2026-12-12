// What sous says to the agents (design 5): the lines it adds to each session's system prompt, the
// note before each entry's prompt, the prompts that make a turn go on, and the replies of its
// tools. The words are the design's, so a change here is a change to the design.

import { joined } from "./errors.js";
import type { Exit, Output } from "./plan.js";

/** A reply to a tool call. A reply that is not accepted goes back as an error. */
export interface Reply {
  text: string;
  accepted: boolean;
}

const ok = (text: string): Reply => ({ text, accepted: true });
const no = (text: string): Reply => ({ text, accepted: false });

/** Where a Codex session's folder is in git, for its lines on escalated git commands. */
export interface CodexGit {
  linked: boolean;
  branch?: string;
}

/**
 * The lines sous adds to a session's system prompt, after the role instructions (5.1). They are
 * the same for every step of a run. A hands-off run says nobody answers in place of the ask line.
 * A Codex session in a git repository adds the lines on escalated commands.
 */
export function systemLines(folder: string, options: { handsOff?: boolean; codexGit?: CodexGit } = {}): string {
  const lines = [
    "You work in a sous workflow run. The run moves through steps, and you do the work of one step at a time.",
    "Each step's task comes as a message. Before the task, sous says which step it is, what the step received, the files to read, the files to save and the step's exits.",
    "The MCP server sous gives you these tools:",
    "- mcp__sous__handoff(message, to): leave the step once its work is done and its files are saved. The text of your turn is not passed on. The message is all the next step gets, with the files you saved. Call it once, then end your turn.",
    options.handsOff
      ? "Nobody answers questions in this run. Decide yourself and write what you assumed in the notes file."
      : "- mcp__sous__ask(question): ask the person who started the run, then end your turn. The answer comes as your next message. Ask only what you cannot decide yourself.",
    "- mcp__sous__start(name, prompt) and mcp__sous__tell(helper, message): start a helper for a side task and write to one you started, in a step whose message says you may. A helper's result and its questions come to you as messages. To wait for them, end your turn without a handoff.",
    "Only you call these tools. A subagent of yours never does.",
    `The notes file of the run is ${folder}/.sous/notes.md. Write your decisions and assumptions there, in one or two lines each, and read what the others wrote.`,
  ];
  if (options.codexGit) {
    const { linked, branch } = options.codexGit;
    lines.push(
      `Codex's sandbox lets you write the folder you work in but not its git data, ${linked ? "which lies outside the worktree" : "which Codex keeps read-only"}. Ask for escalated permissions on the first try of each git command that writes, such as git add, commit, branch, tag, stash or rebase. Codex's reviewer judges each such request. ${
        branch === undefined ? "The folder you work in has a detached HEAD, on no branch." : `The folder you work in is on the branch ${branch}.`
      }`,
      "A sous command from your shell needs escalated permissions too, since it calls the sous server on this machine.",
    );
  }
  return lines.join("\n");
}

/**
 * What an entry received from the entry before it (part 3 of 5.2): an agent's handoff, a script
 * step's outcome, the person's choice at an approval, or the last message of a workflow step's
 * child frame.
 */
export type Received =
  | { kind: "handoff"; step: string; message: string }
  | { kind: "script"; step: string; code: number; output: string; problems?: string[] }
  | { kind: "approval"; step: string; exit: string; note?: string }
  | { kind: "workflow"; step: string; message: string };

/** What the note of an entry says. */
export interface NoteParts {
  /** The workflow's context, for a session that has not had it. */
  context?: string;
  workflow: string;
  step: string;
  /** The entry's number in its step. */
  n: number;
  /** The step's cap, with the entries a resume allowed. */
  cap?: number;
  received?: Received;
  /** The files to read: the sending entry's, then the step's inputs (7.3). */
  read?: FileToRead[];
  /** The output folder and the files to save there. */
  save?: { folder: string; outputs: Output[] };
  exits: Exit[];
  /** The workflow a child frame runs, whose end an exit to done is, in place of the run's. */
  ends?: string;
  /** The step's handoff scripts, each as scriptName gives it. */
  handoff?: string[];
}

/** A file a note names to read: its name, its absolute path once an entry saved it, and its description. */
export interface FileToRead {
  name: string;
  path?: string;
  description?: string;
}

/** The note sous sends before the step's prompt, the parts of 5.2 in order, each left out when it has nothing to say. */
export function entryNote(parts: NoteParts): string {
  const out: string[] = [];
  if (parts.context !== undefined) out.push(`The context of this run:\n\n${parts.context}\n\n---`);
  out.push(`You are in the step ${parts.step} of the workflow ${parts.workflow}. This is entry ${parts.n}${parts.cap === undefined ? "" : ` of at most ${parts.cap}`}.`);
  if (parts.received) out.push(receivedPart(parts.received));
  if (parts.read?.length) out.push(readPart(parts.read));
  if (parts.save?.outputs.length) out.push(savePart(parts.save.folder, parts.save.outputs));
  const exits = exitsPart(parts.exits, parts.ends);
  out.push(parts.handoff?.length ? `${exits}\n${handoffPart(parts.handoff)}` : exits);
  out.push("The task of this step follows.");
  return out.join("\n\n");
}

/** How much of a script step's output the next step's note keeps, from the end. */
const NOTE_OUTPUT = 4000;

/**
 * What an entry received, as its note says it. A nested workflow whose last step left an empty
 * message, as an approval taken with no note does, says so in place of blank lines (decision 115).
 */
function receivedPart(received: Received): string {
  if (received.kind === "handoff") return `The step ${received.step} handed off to this step with this message:\n\n${received.message}`;
  if (received.kind === "workflow") {
    const ended = `The workflow step ${received.step} ended.`;
    return received.message.trim() === "" ? `${ended} Its last step left no message.` : `${ended} Its last step said:\n\n${received.message}`;
  }
  if (received.kind === "script") {
    const problems = received.problems?.length ? ` ${received.problems.join(" ")}` : "";
    return `The script step ${received.step} exited with code ${received.code}.${problems} Its output:\n\n${received.output.slice(-NOTE_OUTPUT) || "(none)"}`;
  }
  const chose = `The person chose the exit ${received.exit} at the approval step ${received.step}.`;
  return received.note === undefined ? chose : `${chose} Their note:\n\n${received.note}`;
}

/** A line, then the description under it, indented, when there is one. */
const described = (line: string, description: string | undefined) => (description ? `${line}\n  ${description}` : line);

function readPart(files: FileToRead[]): string {
  return ["Files you can read:", ...files.map((file) => described(`- ${file.name}: ${file.path ?? "not saved yet"}`, file.description))].join("\n");
}

function savePart(folder: string, outputs: Output[]): string {
  const lines = outputs.map((output) => {
    const line = `- ${output.file}${output.description ? `: ${output.description}` : ""}`;
    if (!output.schema) return line;
    const schema = JSON.stringify(output.schema, null, 2).replaceAll("\n", "\n  ");
    return `${line}\n  It must match this JSON Schema:\n  ${schema}`;
  });
  return [`Before you hand off, save these files in ${folder}:`, ...lines].join("\n");
}

function handoffPart(scripts: string[]): string {
  if (scripts.length === 1) return `When you call handoff, sous runs ${scripts[0]} first. If it fails, you get its output and go on in this turn.`;
  return `When you call handoff, sous first runs ${scripts.join(", then ")}. If one fails, you get its output and go on in this turn.`;
}

/** The exits part. An exit to done ends the run, or the workflow `ends` of a child frame. */
function exitsPart(exits: Exit[], ends: string | undefined): string {
  const start = "When the work of this step is done, call the tool handoff with your message";
  if (exits.length === 1) {
    const to = exits[0]!.to;
    const done = ends === undefined ? "It ends the run, as its result." : `It ends the workflow ${ends}, as its result.`;
    return `${start}. ${to === "done" ? done : `It goes to the step ${to}.`}`;
  }
  return [`${start} and one of these exits in \`to\`:`, ...exits.map((exit) => `- ${exit.name}${exit.when ? `: ${exit.when}` : ""}`)].join("\n");
}

/** The prompt of a turn that ended with no accepted handoff and no question. */
export const CONTINUE = "Continue, or call handoff when this step's work is done.";

/** The prompt of a turn that goes on after a stop, a kill, a usage limit or a join. */
export const CONTINUE_TASK = "Continue the task.";

/** The question an entry waits on after three turns in a row with no accepted handoff and no question (decision 107). */
export const bareTurns = (entry: string): string => `${entry} ended three turns in a row without calling handoff. Tell it what to do, or stop the run.`;

/**
 * The prompt that carries the answer to an agent's question: from the person, the overseer, or the
 * entry of the agent whose tell answered it (decision 105).
 */
export const answered = (by: string, text: string): string => `${by === "person" || by === "overseer" ? `The ${by}` : by} answered:\n\n${text}`;

/** The reason of a run blocked at a step's cap (6.6). */
export const capReason = (step: string, entries: number): string => `The step ${step} was entered ${entries === 1 ? "once" : `${entries} times`}, its cap.`;

/** The reason of a run blocked at a script step that failed with no on_fail (6.8). */
export const scriptBlocked = (step: string, code: number): string => `The script step ${step} exited with code ${code} and has no on_fail. sous resume runs it again.`;

/** Why the run blocked at a script step that exited 0 while its outputs failed checks 6 and 7, with a sentence per problem (7.4). */
export const scriptProblems = (step: string, problems: string[]): string => `The script step ${step} exited with code 0. ${problems.join(" ")} It has no on_fail, so sous resume runs it again.`;

/** A problem of a script step's outputs (7.4): a declared output it did not save. */
export const notSaved = (file: string): string => `It did not save ${file}.`;

/** A problem of an output against its schema, with each error, as check 7 and a script step's problems say it (5.3 and 7.4). */
export const notMatching = (file: string, errors: string[]): string => `${file} does not match its schema: ${errors.join(" ")}`;

/** What a project's setup or teardown script that failed says: the run's reason, or a line of discard's reply. */
export const setupFailed = (phase: "setup" | "teardown", script: string, code: number, output: string): string =>
  `The ${phase} script ${script} failed with exit code ${code}. Its output:\n\n${output || "(none)"}`;

/** The reason of a run that reached a kind of step a later ticket builds. */
export const notYet = (kind: string): string => `sous cannot run ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} step yet.`;

/** The overseer's note, before each question it gets (6.7). */
export function overseerNote(workflow: string, context: string | undefined): string {
  const parts = context === undefined ? [] : [`The context of this run:\n\n${context}\n\n---`];
  parts.push(`You are the overseer of this run of the workflow ${workflow}. You answer the questions of its steps in the person's place.`);
  return parts.join("\n\n");
}

/** The overseer's prompt: the question of an entry, and how to answer it. */
export const overseerPrompt = (step: string, entry: string, question: string): string =>
  `The step ${step} asks this question, in its entry ${entry}:\n\n${question}\n\nWhen you have the answer, call the tool handoff with it as your message. It goes to the step that asked.`;

/** The replies of the tools (5.3, 5.4 and 8.3). */
export const replies = {
  noTurn: () => no("No turn of yours runs now, so there is nothing to hand off."),
  handedAlready: () => no("You handed off already, and a step hands off once. End your turn now."),
  checking: () => no("Your other handoff call is still being checked. Wait for its reply."),
  emptyMessage: () => no("The message is empty. Write what the next step needs in `message`."),
  nameExit: (exits: Exit[]) => no(`Name the exit in \`to\`. This step's exits: ${exits.map((exit) => exit.name).join(", ")}.`),
  noExit: (name: string, exits: Exit[]) => no(`This step has no exit named ${name}. Its exits: ${exits.map((exit) => exit.name).join(", ")}.`),
  handedOff: (to: string) => ok(`Handed off. The run goes to the step ${to}. End your turn now: nothing you write after this reaches anyone.`),
  handedLast: () => ok("Handed off. This was the last step, so the run ends with your message as its result. End your turn now."),
  /** The handoff to done of a step in a child frame, which ends the frame's workflow and not the run. */
  handedEnd: (workflow: string) => ok(`Handed off. This was the last step of the workflow ${workflow}, so it ends with your message as its result. End your turn now.`),
  answeredStep: (step: string) => ok(`Handed off. Your answer goes to the step ${step}. End your turn now: nothing you write after this reaches anyone.`),
  askedPerson: () => ok("Asked the person. End your turn now. The answer comes as your next message."),
  askedOverseer: () => ok("Asked the overseer, who answers in the person's place. End your turn now. The answer comes as your next message."),
  nobody: () => no("Nobody is available. Decide yourself, write what you assumed in the notes, and go on."),
  noTurnToAsk: () => no("No turn of yours runs now, so there is nobody to ask."),
  emptyQuestion: () => no("The question is empty. Write it in `question`."),
  askedAlready: () => no("You asked already. End your turn now. The answer comes as your next message."),
  askAfterHandoff: () => no("You handed off already, so there is nobody to ask. End your turn now."),
  noHelpers: () => no("This step does not allow helpers. Do the side task yourself."),
  noTool: (name: string) => no(`sous has no tool ${name}. Its tools are handoff, ask, start and tell.`),
  /** Check 6: declared outputs are not in the output folder `folder`. It names each of them. */
  missingOutput: (files: string[], folder: string) =>
    no(`The handoff did not go through. This step must save ${joined(files)} in ${folder} first. Save ${files.length === 1 ? "it" : "them"} and call handoff again.`),
  /** Check 7: JSON outputs that do not parse or do not match their schemas, each with its errors, one sentence per error (decision 75). */
  badOutput: (outputs: { file: string; errors: string[] }[]) =>
    no(
      `The handoff did not go through. ${outputs.map((output) => notMatching(output.file, output.errors)).join(" ")} Fix the ${outputs.length === 1 ? "file" : "files"} and call handoff again.`,
    ),
  /**
   * Check 8 (decision 56): `script` names the script with its args, or the run line. `changed` is
   * the file of a script whose working copy differs from sous's copy.
   */
  scriptFailed: (script: string, code: number, output: string, changed: string | undefined) =>
    no(
      `The handoff did not go through. The handoff script ${script} failed with exit code ${code}. Its output:\n\n${output || "(none)"}\n\nFix the cause and call handoff again.${
        changed === undefined ? "" : `\n\nsous runs its own copy of ${changed}, saved when the run started. Changes to that file do not change what runs.`
      }`,
    ),
};
