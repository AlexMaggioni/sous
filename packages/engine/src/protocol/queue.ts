// The messages that wait for one session until its next turn, and a delivery as a turn's journal
// row records it. The inbox stays for the person's questions. These are the contract's
// types. Nothing here does I/O.

import type { SessionRef } from "./calls.js";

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
  /** The room whose turn sent it, for a `say` in a room turn. */
  room?: string;
}

/**
 * A message as the recipient's journal row records it, in the turn whose note block delivered it,
 * in the order of delivery. Replay reads it back and calls no program. Only what the script wrote
 * counts in a call's hash, so deliveries never do.
 */
export type Delivery = Omit<QueuedMessage, "to">;
