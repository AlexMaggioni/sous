// The messages that wait for one session until its next turn, and a delivery as a turn's journal
// row records it, the order a note block delivers them in, and the note block's text for them. The
// inbox stays for the person's questions. Nothing here does I/O.

import type { SessionRef } from "./calls.js";
import { WORDS } from "./words.js";

/**
 * Who sent a message. Three senders use a session's queue:
 *
 * - the person, with `sous tell`, when the step is between two turns
 * - another agent, with `say`. A message from one of the program's own subagents counts as its
 *   session's, and `subagent` keeps its id.
 * - a child session, when it reported done (its result), failed (its reason) or asked the person
 *   (a line that says so)
 */
export type MessageSender =
  | { kind: "person" }
  | { kind: "agent"; session: SessionRef; subagent?: string }
  | { kind: "child"; session: SessionRef; event: "done" | "failed" | "asked" };

/**
 * A message waiting in one session's queue. The engine checks it against the sender's grant
 * before it stores it in the run's files, and delivers it at the start of the recipient's next
 * turn, in the note block. A `say` to several labels makes one message per recipient, each with
 * its own `order`. A message stored and not yet delivered when a worker dies is delivered after
 * the resume.
 */
export interface QueuedMessage {
  /** Unique in the run, so a message is delivered once. */
  id: string;
  from: MessageSender;
  /** The recipient. */
  to: SessionRef;
  /** The text as the sender wrote it, or the line sous writes for a child that failed or asked. */
  text: string;
  /** A child's result, when it reported done. */
  result?: unknown;
  /**
   * The message's place in the whole run, from 0, in the order the engine stores messages. Row
   * indices of different scopes do not compare, so this one number orders the run. The engine
   * stores an agent's messages when the sending turn's row is written, in call order within the
   * turn, a child's done, failed or asked message when the child's row is written, and the
   * person's message when `sous tell` stores it. A note
   * block delivers the person's messages first, then the others, each group by this number.
   */
  order: number;
}

/**
 * A message as the recipient's journal row records it, in the turn whose note block delivered it,
 * in the order of delivery. Replay reads it back and calls no program. Only what the script wrote
 * counts in a call's hash, so deliveries never do.
 */
export type Delivery = Omit<QueuedMessage, "to">;

/** A message as its sender gives it, to one or more recipients. The store gives each its order. */
export interface SentMessage {
  /** Unique in the run. With several recipients, each message's id is this id and its index. */
  id: string;
  from: MessageSender;
  /** The recipients, in the order the sender named them. */
  to: readonly SessionRef[];
  text: string;
  result?: unknown;
}

/**
 * The run's queue, which the engine hands the core. It keeps the messages in the files of the run
 * the person started, so nested runs share one `order`, and it knows which ones a turn delivered.
 */
export interface QueueStore {
  /**
   * Stores one message per recipient, each with the next `order`, and returns them. A recipient's
   * entry whose id the store holds already is not stored again, and the stored one comes back; an
   * entry it lacks, such as one a dying worker never wrote, is stored.
   */
  append(message: SentMessage): QueuedMessage[];
  /** The messages for `to` that no turn delivered yet, in the order a note block delivers them. */
  undelivered(to: SessionRef): QueuedMessage[];
  /** Marks the messages with these ids delivered, once the turn that delivered them ended. */
  delivered(ids: readonly string[]): void;
}

/** The messages of `sent`, one per recipient in the order the sender named them, with orders from
 *  `first` on. A message to one recipient keeps the sent id. With several, each id is the sent id,
 *  a slash and the recipient's index. */
export function perRecipient(sent: SentMessage, first: number): QueuedMessage[] {
  const { to, result, ...message } = sent;
  return to.map((recipient, index) => ({
    ...message,
    id: to.length === 1 ? sent.id : `${sent.id}/${index}`,
    to: recipient,
    ...(result === undefined ? {} : { result }),
    order: first + index,
  }));
}

/** The messages of `stored` for `to`, the same scope and key, that are not `delivered`: the
 *  person's first, then the others, each group by order. */
export function undelivered(stored: readonly QueuedMessage[], delivered: ReadonlySet<string>, to: SessionRef): QueuedMessage[] {
  const group = (message: QueuedMessage) => (message.from.kind === "person" ? 0 : 1);
  return stored
    .filter((message) => message.to.scope === to.scope && message.to.key === to.key && !delivered.has(message.id))
    .sort((left, right) => group(left) - group(right) || left.order - right.order);
}

/** The messages as the journal row records them, with no recipient. */
export function toDeliveries(messages: readonly QueuedMessage[]): Delivery[] {
  return messages.map(({ to: _to, ...delivery }) => delivery);
}

/**
 * The note block's part that delivers `deliveries`, in their order, or undefined when there are
 * none. WORDS.messages opens it. Each message follows after a blank line: "From <label>:", with
 * the sending session's label or WORDS.person, then the text as the sender wrote it, and a child's
 * result as JSON on the next line.
 */
export function noteOfDeliveries(deliveries: readonly Delivery[]): string | undefined {
  if (deliveries.length === 0) return undefined;
  const lines: string[] = [WORDS.messages];
  for (const { from, text, result } of deliveries) {
    lines.push("", `From ${from.kind === "person" ? WORDS.person : from.session.label}:`, text);
    if (result !== undefined) lines.push(JSON.stringify(result));
  }
  return lines.join("\n");
}
