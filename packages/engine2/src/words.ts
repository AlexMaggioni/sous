// What sous2 says to the agents: the system words of a member's session, the replies of the
// handoff tool, and the note that frames a turn's prompt. It decides from what it is given.

import type { CommandResult, Message } from "./store.js";
import { DONE, PERSON, type Member } from "./workflow.js";

/** The prompt of a turn that follows a turn with no accepted handoff. */
export const CONTINUE = "Continue, or hand off when you are done.";

/** The tool's name on Claude Code. On Codex the server and the tool are named the same. */
const TOOL = "mcp__sous__handoff";

const list = (names: string[]) => names.join(", ");

/** Every name a member may hand to: its routes, then the person. */
export const targetsOf = (member: Member): string[] => [...Object.keys(member.to).filter((name) => name !== PERSON), PERSON];

/** The lines sous2 adds to the member's system prompt. */
export function systemWords(name: string, member: Member): string {
  const routes = Object.entries(member.to).map(([to, route]) => `- ${to}${route.run ? `, once the command \`${route.run}\` passes` : ""}`);
  const lines = [
    `You are ${name}, one member of a team of agent sessions in a sous run.`,
    `Work moves only through the tool ${TOOL}(to, message). The text of your turn is not passed on: the message is all the receiver gets.`,
    "You can hand to:",
    ...routes,
    `- ${PERSON}, to ask the person who started the run.`,
  ];
  if (member.next) lines.push(`Leave out \`to\` to hand to ${member.next}.`);
  if (DONE in member.to) lines.push(`A handoff to ${DONE} ends the run, and its message is the run's result.`);
  lines.push("Call handoff once, when your part is done, then end your turn.");
  return lines.join("\n");
}

/** A reply to a handoff call. */
export interface Reply {
  text: string;
  accepted: boolean;
}

const refused = (text: string): Reply => ({ text, accepted: false });

export const replies = {
  accepted(to: string): Reply {
    if (to === DONE) return { text: "Handed to done: the run ends with your message as its result. End your turn now.", accepted: true };
    if (to === PERSON) return { text: "Handed to the person, who will read your message. End your turn now.", accepted: true };
    return { text: `Handed to ${to}. End your turn now: nothing you write after this reaches anyone.`, accepted: true };
  },
  second: () => refused("You handed off already in this turn, and a turn hands off once. End your turn now."),
  noTurn: () => refused("No turn of yours runs now, so there is nothing to hand off."),
  busy: () => refused("Your other handoff call is still being checked. Wait for its reply."),
  empty: () => refused("The message is empty. Write what the receiver needs in `message`."),
  noTarget: (member: Member) => refused(`Name who gets the message in \`to\`. You can hand to: ${list(targetsOf(member))}.`),
  outside: (to: string, member: Member) => refused(`You cannot hand to ${to}. You can hand to: ${list(targetsOf(member))}.`),
  commandFailed: (to: string, command: CommandResult) =>
    refused(`The handoff to ${to} did not go through: its command \`${command.run}\` failed with exit code ${command.code}. Its output:\n${command.output || "(none)"}\nFix the cause and call handoff again.`),
};

/** A message as its receiver reads it: the text, then the output of the route's command when it had one. */
export function deliveredText(message: Pick<Message, "text" | "command">): string {
  const command = message.command;
  if (!command) return message.text;
  const output = command.output ? `Its output:\n${command.output}` : "It printed nothing.";
  return `${message.text}\n\nThe command \`${command.run}\` passed. ${output}`;
}

/**
 * A turn's prompt and note. The start member's first turn gets the brief alone, exactly as typed.
 * Any other turn gets the last waiting message as the prompt, and a note with the brief when the
 * session has not had it, the earlier waiting messages, and who the last one is from. A turn with
 * no waiting message is told to continue.
 */
export function turnPrompt(waiting: Message[], briefed: boolean, brief: string): { prompt: string; note?: string } {
  const last = waiting.at(-1);
  if (!last) return { prompt: CONTINUE };
  if (waiting.length === 1 && last.seq === 1) return { prompt: last.text };
  const parts: string[] = [];
  if (!briefed) parts.push(`The brief of this run, from the person who started it:\n\n${brief}`);
  for (const message of waiting.slice(0, -1)) {
    if (message.seq !== 1) parts.push(`An earlier message to you, from ${message.from}:\n\n${deliveredText(message)}`);
  }
  parts.push(`The message below is from ${last.from}.`);
  return { prompt: deliveredText(last), note: parts.join("\n\n---\n\n") };
}
