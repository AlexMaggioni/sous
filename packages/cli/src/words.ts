// What sous says to the agents: the system words of a member's session, the replies of the tools
// handoff and start, and the note that frames a turn's prompt. It decides from what it is given.

import { PROGRAM_NAMES } from "./settings.js";
import type { Shown } from "./show.js";
import type { CommandResult, Message, ResolvedAgent, RunMember, RunRecord } from "./store.js";
import { DONE, PERSON, type Member } from "./workflow.js";

/** The prompt of a turn that follows a turn with no accepted handoff. */
const CONTINUE = "Continue, or hand off when you are done.";

/** The prompt of a turn that goes on with work a stop, a kill, a usage limit or the person cut. */
const CONTINUE_TASK = "Continue the task.";

/** What a hands-off run answers to a question to the person. */
const NOBODY = "Nobody is available. Decide yourself, write what you assumed in the notes, and go on.";

/** What sous approve sends from the person. */
export const APPROVED = "Approved.";

/** The tools' names on Claude Code. On Codex the server and the tool are named the same. */
const TOOL = "mcp__sous__handoff";
const START = "mcp__sous__start";

const list = (names: string[]) => names.join(", ");

/** Every name a member may hand to: its routes, then the person. */
const targetsOf = (member: Member): string[] => [...Object.keys(member.to).filter((name) => name !== PERSON), PERSON];

/**
 * The lines sous adds to the member's system prompt. notes is the path of the run's notes file.
 * runId is the run's id, which the helper sentence names. overseer: the member answers the team's
 * questions in the person's place. starter: in a helper run, the member that started it, which
 * gets the run's result and its questions, unless the route to the person needs approval. branch:
 * a helper run's own branch, when it works in a worktree of its own. codexGit: for a Codex member
 * whose folder is in a git repository, whether the folder is in a linked worktree, and the branch
 * HEAD names, none on a detached HEAD. Codex's sandbox lets the member write no git data: a linked
 * worktree's lies outside the folder, and Codex keeps a main checkout's read-only. So the member
 * reads to ask for escalated permissions on the first try of a git command that writes, git add
 * first, and that Codex's reviewer judges each such request.
 *
 * A member that may start helpers reads how to wait for them: end the turn, since a handoff to the
 * person asks a question. One with a route to done also reads that a handoff to done stops every
 * helper that still works, and its last line says to call handoff once no helper of its still works
 * or it means to stop the rest. One on Codex (codex) also reads that Codex's tools for its own
 * agents, such as wait_agent, do not see sous helpers, so it ends its turn to wait. A helper member
 * with a route to done reads to send its result there and not to the person, since after a handoff
 * to the person it waits for an answer.
 */
export function systemWords(
  name: string,
  member: Member,
  notes: string,
  options: { runId: string; overseer?: boolean; starter?: string; branch?: string; codex?: boolean; codexGit?: { linked: boolean; branch?: string } },
): string {
  const routes = Object.entries(member.to)
    .filter(([to]) => to !== PERSON)
    .map(([to, route]) => `- ${to}${route.run ? `, once the command \`${route.run}\` passes` : ""}`);
  const approval = member.to[PERSON]?.approval ? " The person must approve what you hand there before you go on, so hand your draft there and wait for the answer." : "";
  const person =
    options.starter && !approval ? `- ${PERSON}, to ask. In this helper run your question goes to ${options.starter}, which started it.` : `- ${PERSON}, to ask the person who started the run.${approval}`;
  const lines = [
    `You are ${name}, one member of a team of agent sessions in a sous run.`,
    `Work moves only through the tool ${TOOL}(to, message). The text of your turn is not passed on: the message is all the receiver gets.`,
    "You can hand to:",
    ...routes,
    person,
  ];
  if (options.overseer) lines.push("You answer the team's questions in the place of the person who started the run. A question comes to you as a message. Leave out `to` to send your answer back to the member that asked.");
  else if (member.next) lines.push(`Leave out \`to\` to hand to ${member.next}.`);
  const toDone = Object.hasOwn(member.to, DONE);
  if (toDone) {
    lines.push(
      options.starter
        ? `A handoff to ${DONE} ends this helper run, and its message goes to ${options.starter}, which started it, as the result. Send your result that way and not to ${PERSON}, since after a handoff to ${PERSON} you wait for an answer.`
        : `A handoff to ${DONE} ends the run, and its message is the run's result.`,
    );
  }
  if (options.starter && options.branch) {
    lines.push(`You work in a worktree of your own, on the branch ${options.branch}. Commit your work there before you hand to ${DONE}, since ${options.starter} takes it from the branch.`);
  }
  if (member.helpers !== false) {
    lines.push(
      `For a side task, start a helper with the tool ${START}(name, prompt). name is a saved workflow, an agent, the path of a workflow file, or a name of your choosing for a plain session. The tool answers at once with the helper's name and run id. The helper's result and its questions come to you as messages from it. To wait for them, end your turn without a handoff. Your next turn starts when one comes. A handoff to ${PERSON} asks a question, so don't use it to wait. ${
        toDone ? `A handoff to ${DONE} stops every helper that still works, so hand to ${DONE} only once you have the results you need, or to stop the rest on purpose. ` : ""
      }\`sous status --tree ${options.runId}\` lists your helpers, and the sous skill says how to choose and lead them.`,
    );
    if (options.codex) lines.push("Codex's tools for its own agents, such as wait_agent, do not see sous helpers. To wait for a helper, end your turn.");
  }
  lines.push(`The notes file of the run is ${notes}. Write your decisions and assumptions there, in one or two lines each, and read what the others wrote.`);
  if (options.codexGit) {
    const { linked, branch } = options.codexGit;
    lines.push(
      `Codex's sandbox lets you write the folder you work in but not its git data, ${linked ? "which lies outside the worktree" : "which Codex keeps read-only"}. Ask for escalated permissions on the first try of each git command that writes, such as git add, commit, branch, tag, stash or rebase. Codex's reviewer judges each such request. ${
        branch === undefined ? "The folder you work in has a detached HEAD, on no branch." : `The folder you work in is on the branch ${branch}.`
      }`,
    );
  }
  lines.push(`Call handoff once, when your part is done${toDone && member.helpers !== false ? " and no helper of yours still works or you mean to stop the rest" : ""}, then end your turn.`);
  return lines.join("\n");
}

/** The first message to the setup member, from the person, which names the team's start member. */
export function setupPrompt(start: string): string {
  return [
    "Get this new worktree ready for the team.",
    "Read the project's own instructions, such as README.md, AGENTS.md or CLAUDE.md, and get the project's tests to run here.",
    "A new worktree lacks the files git ignores, such as .env.",
    `When the tests run, hand to ${start} with what you did and how to run them.`,
    `If you cannot get them to run, hand to ${PERSON} with the reason.`,
  ].join(" ");
}

/** A reply to a handoff call. */
export interface Reply {
  text: string;
  accepted: boolean;
}

const refused = (text: string): Reply => ({ text, accepted: false });

/** What a setting given to start as an input of its own takes, for the sentence that points it to `set`. */
const IN_SET: Record<string, [string, string]> = { model: ["a model", "name"], effort: ["an effort", "level"], harness: ["a harness", "name"] };

/** A member's harness, then its model and effort when set, from the member's lines over its agent file's. */
const settingsOf = (member: Member, agent: ResolvedAgent) => [PROGRAM_NAMES[agent.program], member.model ?? agent.model, member.effort ?? agent.effort].filter(Boolean).join(", ");

/** The words joined as "a", "a and b", or "a, b and c". */
export function joined(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/**
 * What a helper runs, for the reply to start, from its record once launched. `asked` is the name it
 * was started with, and `members` are its own, without setup and the overseer sous added.
 */
export function helperShape(record: RunRecord, asked: string, members: string[]): string {
  const workflow = record.workflow;
  if (!workflow) {
    const [name] = members as [string];
    const agent = record.agents[name]!;
    const on = `on ${settingsOf(record.team.members[name]!, agent)}`;
    return agent.file === undefined ? `a plain session ${on}, since no workflow or agent is named ${asked}.` : `the agent ${asked} ${on}.`;
  }
  const what = asked.endsWith(".md") ? `the workflow file ${workflow.file}` : `the workflow ${asked}`;
  const each = members.map((name) => `${name} (${settingsOf(record.team.members[name]!, record.agents[name]!)})`);
  return `${what} with ${members.length} ${members.length === 1 ? "member" : "members"}, ${joined(each)}.`;
}

/** Where a helper works, for the reply to start. */
export const helperPlace = (record: RunRecord): string =>
  record.branch === undefined
    ? `It shares your folder ${record.folder}.`
    : `It works in ${record.folder} on the branch ${record.branch}, made from your last commit. Your uncommitted changes are not in it.`;

/** The problem of a workflow file whose name is no helper's name. It goes before the file's other problems. */
export const FILE_NAME = "A helper's name takes letters, digits, dashes and underscores. Set the file's `name` key to such a name.";

export const replies = {
  accepted(to: string): Reply {
    if (to === DONE) return { text: "Handed to done: the run ends with your message as its result. End your turn now.", accepted: true };
    if (to === PERSON) return { text: "Handed to the person, who will read your message. End your turn now.", accepted: true };
    return { text: `Handed to ${to}. End your turn now: nothing you write after this reaches anyone.`, accepted: true };
  },
  approval: (): Reply => ({ text: "Handed to the person for approval. End your turn now. Their answer comes as your next prompt.", accepted: true }),
  /** In a helper run: the question goes to the member that started it. */
  starter: (member: string): Reply => ({
    text: `Handed to ${member}, which started this run and answers in the person's place. End your turn now. The answer comes as your next prompt.`,
    accepted: true,
  }),
  overseer: (): Reply => ({ text: "Handed to the overseer, who answers in the person's place. End your turn now. The answer comes as your next prompt.", accepted: true }),
  nobody: () => refused(NOBODY),
  cut: (to: string) => refused(`The handoff to ${to} did not go through: the run was stopped while its command ran.`),
  second: () => refused("You handed off already in this turn, and a turn hands off once. End your turn now."),
  noTurn: () => refused("No turn of yours runs now, so there is nothing to hand off."),
  busy: () => refused("Your other handoff call is still being checked. Wait for its reply."),
  empty: () => refused("The message is empty. Write what the receiver needs in `message`."),
  noTarget: (member: Member) => refused(`Name who gets the message in \`to\`. You can hand to: ${list(targetsOf(member))}.`),
  outside: (to: string, member: Member) => refused(`You cannot hand to ${to}. You can hand to: ${list(targetsOf(member))}.`),
  commandFailed: (to: string, command: CommandResult) =>
    refused(`The handoff to ${to} did not go through: its command \`${command.run}\` failed with exit code ${command.code}. Its output:\n${command.output || "(none)"}\nFix the cause and call handoff again.`),
  /** The helper's name and run, what it runs and where it works, as helperShape and helperPlace say. */
  started: (name: string, id: string, shape: string, place: string): Reply => ({
    text: `Started the helper ${name}, run ${id}: ${shape} ${place} Its result comes to you as a message from ${name}. Go on with your work, or end your turn without a handoff to wait for the result.`,
    accepted: true,
  }),
  noHelpers: () => refused("You have no tool start, since your member sets helpers: false. Do the side task yourself."),
  startAfterHandoff: () => refused("You handed off already in this turn, so you cannot start a helper now. End your turn now."),
  startNoTurn: () => refused("No turn of yours runs now, so you cannot start a helper."),
  startArgs: () =>
    refused("Name the helper in `name`, with letters, digits, dashes and underscores, or give the path of a workflow file that ends in .md. A plain session or an agent also needs its task in `prompt`."),
  startUnknown: (key: string) => {
    const [what, value] = IN_SET[key] ?? [];
    return refused(`start has no input ${key}. Its inputs are name, prompt, set, inputs, place and why.${what ? ` Put ${what} in set, as "${key}=<${value}>".` : ""}`);
  },
  startSet: () => refused('`set` takes a list of settings, each as [<member>.]<key>=<value>, such as ["model=opus"].'),
  startPlace: () => refused("`place` takes worktree or folder."),
  startNoCommit: (folder: string) => refused(`place: worktree needs a git repository with a commit, and ${folder} is in none. Leave \`place\` out to share the folder.`),
  startWhy: () => refused("`why` takes one line of text."),
  /** A setting that settings.ts refused, with its text. */
  startSetting: (text: string) => refused(text),
  startInputs: () => refused('Give `inputs` as an object of strings, such as {"ticket": "TK-142"}.'),
  startNoFile: (file: string) => refused(`There is no workflow file ${file}.`),
  startNoWorkflow: (name: string, workflows: string[]) =>
    refused(`${name} is no workflow, so it takes no inputs. ${workflows.length ? `The workflows are: ${list(workflows)}.` : "There are no saved workflows."}`),
  startReserved: (name: string) => refused(`${name} is where handoffs go, not a helper. Choose another name.`),
  startFailed: (name: string, reason: string) => refused(`The helper ${name} did not start: ${reason}`),
  /** A workflow with problems. When `missing` required inputs have no value, it also says where start takes them. */
  startProblems: (name: string, file: string, problems: string[], missing: number): Reply =>
    replies.startFailed(name, `${file}: ${[...problems, ...(missing ? [`In start, give ${missing === 1 ? "it" : "them"} in inputs.`] : [])].join(" ")}`),
};

/** A message as its receiver reads it: the text, then the output of the route's command when it had one. */
export function deliveredText(message: Pick<Message, "text" | "command">): string {
  const command = message.command;
  if (!command) return message.text;
  const output = command.output ? `Its output:\n${command.output}` : "It printed nothing.";
  return `${message.text}\n\nThe command \`${command.run}\` passed. ${output}`;
}

/** The member is the one that started the run whose parent this is. */
export const byStarter = (by: RunMember, parent: RunRecord["parent"]): boolean => parent?.run === by.run && parent.member === by.member;

/**
 * Who sent a message that a member's sous tell wrote: the member that started the receiver's run,
 * or a member of another run, named with its run. parent is the receiver's run's parent.
 */
export function fromSentence(by: RunMember, parent: RunRecord["parent"]): string {
  if (byStarter(by, parent)) return `The message below is from ${by.member}, which started this run.`;
  return `The message below is from ${by.member} of run ${by.run}.`;
}

/**
 * What a member's note says of its helpers, section 5.4 of the dynamic workflows design. sous
 * derives it when the turn starts, from the message and the helper's record, and stores none of it.
 */
export const helperNote = {
  /** The message a stop of the helper alone sends its starter. */
  stopped: (name: string) => `The helper ${name} was stopped before it sent a result.`,
  /** A helper's question that got its answer, from the person or the member, after sous sent it on and before this turn. */
  answered: (name: string, id: string) => `The helper ${name}, run ${id}, asked the question below and got its answer before this turn, so it needs none from you.`,
  /** A helper's question, and the command that answers it. member names the member that asks, in a helper with more than one. */
  asks: (name: string, id: string, member: string | undefined, handsOff: boolean) =>
    `The helper ${name}, run ${id}, asks the question below and waits for your answer. Answer with: sous tell ${id}${member === undefined ? "" : ` ${member}`} "<answer>". ${
      handsOff ? "Nobody else answers in this run, so decide, write what you assumed in the notes, and answer." : "If only the person can answer, ask them with handoff, then pass the answer on."
    }`,
  /**
   * What the helper's run is now. worktree is the branch and folder of a done helper that worked in
   * a worktree of its own, and unread a message of the member's that the helper ended before it read,
   * quoted to its first 200 characters, code points, and ... when it has more.
   */
  is: (name: string, id: string, status: Shown, worktree?: { branch: string; folder: string }, unread?: string) => {
    const now: Record<Shown, string> = {
      done: `is done.${worktree ? ` It worked on the branch ${worktree.branch} in ${worktree.folder}.` : ""}`,
      failed: "failed.",
      stopped: `is stopped. sous resume ${id} lets it go on.`,
      interrupted: `is interrupted. sous resume ${id} lets it go on.`,
      running: "works again.",
      waiting: "works again.",
    };
    return `The helper ${name}, run ${id}, ${now[status]}${unread === undefined ? "" : ` It ended before it read your message: "${cut(unread, 200)}"`}`;
  },
  /** The member's helpers that still work, of all it has, and those whose question waits for its answer. */
  count: (working: string[], total: number, waits: string[]) => {
    const still =
      working.length === 0
        ? "No helper of yours still works."
        : total === 1
          ? `Your one helper still works: ${working[0]}.`
          : `${working.length} of your ${total} helpers still ${working.length === 1 ? "works" : "work"}: ${working.join(", ")}.`;
    return [still, ...waits.map((name) => `${name} waits for your answer.`)].join(" ");
  },
};

/** The text's first `width` characters, code points so an emoji stays whole, and ... when it has more. */
function cut(text: string, width: number): string {
  const points = Array.from(text);
  return points.length > width ? `${points.slice(0, width).join("")}...` : text;
}

/** The sentences of a turn's note on the member's helpers: one for each message from a helper, by its seq, and the count. */
export interface HelperNotes {
  said: Map<number, string>;
  count?: string;
}

/** A turn's prompt, its note, the messages it carries, and whether the session has the brief after it. */
export interface TurnPrompt {
  prompt: string;
  note?: string;
  seqs: number[];
  briefed: boolean;
}

const briefPart = (brief: string) => `The brief of this run, from the person who started it:\n\n${brief}`;

/**
 * A turn's prompt and note. The brief, the message flagged brief that the start member gets, is its
 * turn's prompt exactly as typed, and the messages that came before it go in the note. Any other
 * turn gets the last waiting message as the prompt, and a note with the brief when the session has
 * not had it, the earlier waiting messages, and who the last one is from. A turn with no waiting
 * message is told to continue, or with goOn to continue the task it was cut in.
 *
 * brief is undefined for the setup member, which readies the worktree and never gets the brief.
 *
 * A message from the person that a member's sous tell wrote names that member, as fromSentence
 * says. parent is the receiver's run's parent, for that sentence.
 *
 * helpers holds what the note says of the member's helpers. A message's sentences go first in its
 * part, and the count goes once, in the last part, before the sentence that names the sender.
 *
 * takesNote says whether the program keeps the note of a prompt. When it drops it, such as for
 * Codex's /compact, the earlier waiting messages go first in a turn of their own, and the prompt
 * then goes alone.
 */
export function turnPrompt(
  waiting: Message[],
  briefed: boolean,
  brief: string | undefined,
  options: { goOn?: boolean; takesNote?: (prompt: string) => boolean; parent?: RunRecord["parent"]; helpers?: HelperNotes } = {},
): TurnPrompt {
  const last = waiting.at(-1);
  const giveBrief = !briefed && brief !== undefined;
  if (!last) {
    const prompt = options.goOn ? CONTINUE_TASK : CONTINUE;
    return giveBrief ? { prompt, note: briefPart(brief), seqs: [], briefed: true } : { prompt, seqs: [], briefed };
  }
  const prompt = last.brief ? last.text : deliveredText(last);
  const earlier = waiting.slice(0, -1);
  if (earlier.length === 0 && last.brief) return { prompt, seqs: [last.seq], briefed: true };
  if (options.takesNote?.(prompt) === false) {
    if (earlier.length > 0) return turnPrompt(earlier, briefed, brief, options);
    return { prompt, seqs: [last.seq], briefed };
  }
  const parts: string[] = [];
  if (giveBrief && !last.brief) parts.push(briefPart(brief));
  const said = (message: Message) => options.helpers?.said.get(message.seq);
  for (const message of earlier) {
    if (!message.brief) parts.push([said(message), `An earlier message to you, from ${message.from}:\n\n${deliveredText(message)}`].filter(Boolean).join("\n\n"));
  }
  if (last.brief) parts.push(`The message below is the brief of this run, from ${last.from}.`);
  else {
    const from = last.from === PERSON && last.by ? fromSentence(last.by, options.parent) : `The message below is from ${last.from}.`;
    parts.push([said(last), options.helpers?.count, from].filter(Boolean).join(" "));
  }
  return { prompt, note: parts.join("\n\n---\n\n"), seqs: waiting.map((m) => m.seq), briefed: giveBrief || last.brief ? true : briefed };
}
