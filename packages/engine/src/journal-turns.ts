// A run's journal by session and turn, for a test that compares two runs of one script. Call
// indexes follow timing even in a run nobody cut off, so two runs are compared by session and
// turn, never by index (DESIGN "Resume and replay"). Each row goes under its scope, its session's
// key and the session's own turn count, from 1 in index order. It keeps the row's call hash, its
// result, its tool calls (tool, arguments and reply), the calls of a person's program that joined
// the session (the same three), its deliveries and its parent's scope, session and turn. It
// refuses an empty journal, so two runs that journaled nothing never compare equal. It leaves out
// what differs between two runs that did the same work: indexes, session ids, times, costs, the
// order number of a delivery, the run id inside ids, which it writes as RUN, and the random id of
// a message a say sent, which it writes as the turn and call that sent it.
//
// A reply's words can differ between two runs that did the same work: a start that runs again
// after the worker died between the child's line and its launch gets its child back, with other
// words than "Started". With `replies: "codes"` a reply keeps only whether the call was accepted
// and its refusal code. The default keeps the reply in full.
//
// Internal: tests reach it through testing.ts, and sous's code never imports it.

import type { CallReply } from "./protocol/calls.js";
import type { JournalEntry } from "./workflow-result.js";

/** A call's reply with `replies: "codes"`: whether it was accepted, and its code when it was not. */
export interface TurnCode {
  accepted: boolean;
  code?: string;
}

/** One row of a session's turn, without what differs from one run to the next. Each reply is a
 *  CallReply in full, or a TurnCode with `replies: "codes"`. */
export interface TurnRow<Reply = CallReply> {
  hash: string;
  result: unknown;
  toolCalls: { tool: string; args: unknown; reply: Reply }[];
  /** The calls of the person's program in the session they stepped into, on the row they went to. */
  joined?: { tool: string; args: unknown; reply: Reply }[];
  deliveries: { id: string; from: unknown; text: string; result?: unknown }[];
  /** The parent's scope, session key and turn count, on a child's row. The turn is null when no
   *  row of that session sits at the index the row names. */
  parent?: { scope: string; session: string; turn: number | null };
}

/** The placeholder that stands for the run id in every id and scope. */
export const RUN = "RUN";

/**
 * The rows of a run's journal keyed `<scope> <session key> #<turn>`, with `runId` written as RUN.
 * A row's session key is its session's key, else its call's label. A delivery's id that an accepted
 * say of the journal sent is written `<scope> <session key> #<turn> call <n>`, n counting the
 * sending row's tool calls from 1, with the recipient's `/<i>` after it when the say had several;
 * any other id stays as it is. Two journals that did the same work give deeply equal objects,
 * whatever order their calls took. It throws on an empty journal.
 */
export function journalByTurn(rows: readonly JournalEntry[], runId: string, options?: { replies?: "full" }): Record<string, TurnRow>;
export function journalByTurn(rows: readonly JournalEntry[], runId: string, options: { replies: "codes" }): Record<string, TurnRow<TurnCode>>;
export function journalByTurn(rows: readonly JournalEntry[], runId: string, { replies = "full" }: { replies?: "full" | "codes" } = {}): Record<string, TurnRow<CallReply | TurnCode>> {
  if (rows.length === 0) throw new Error(`journalByTurn: the journal of ${runId} has no rows`);
  const scopeOf = (row: JournalEntry) => row.scope ?? runId;
  const keyOf = (row: JournalEntry) => row.session?.key ?? row.call?.label ?? "";
  const sessionOf = (row: JournalEntry) => `${scopeOf(row)} ${keyOf(row)}`;
  const sorted = [...rows].sort((a, b) => a.index - b.index);
  const turnOf = new Map<JournalEntry, number>();
  const counts = new Map<string, number>();
  for (const row of sorted) {
    const turn = (counts.get(sessionOf(row)) ?? 0) + 1;
    counts.set(sessionOf(row), turn);
    turnOf.set(row, turn);
  }
  const parentOf = (row: JournalEntry): TurnRow["parent"] => {
    if (!row.parent) return undefined;
    const { session, turn } = row.parent;
    const at = sorted.find((one) => scopeOf(one) === session.scope && one.index === turn && keyOf(one) === session.key);
    return { scope: session.scope, session: session.key, turn: at ? turnOf.get(at) ?? null : null };
  };
  // Each say's message id, by the turn and call that sent it.
  const sent = new Map<string, string>();
  for (const row of sorted) {
    (row.toolCalls ?? []).forEach((call, at) => {
      if (call.message && call.reply.accepted) sent.set(call.message.id, `${sessionOf(row)} #${turnOf.get(row)} call ${at + 1}`);
    });
  }
  const idOf = (id: string) => {
    const [, message, recipient] = /^(.*)(\/\d+)$/.exec(id) ?? [];
    return sent.get(id) ?? (message !== undefined && sent.has(message) ? `${sent.get(message)}${recipient}` : id);
  };
  const replyOf = (reply: CallReply): CallReply | TurnCode => (replies === "full" ? reply : { accepted: reply.accepted, ...(reply.accepted ? {} : { code: reply.code }) });
  const callsOf = (calls: JournalEntry["toolCalls"]) => (calls ?? []).map((call) => ({ tool: call.tool, args: call.args, reply: replyOf(call.reply) }));
  const out: Record<string, TurnRow<CallReply | TurnCode>> = {};
  for (const row of sorted) {
    out[`${sessionOf(row)} #${turnOf.get(row)}`] = {
      hash: row.hash,
      result: row.result,
      toolCalls: callsOf(row.toolCalls),
      ...(row.joined ? { joined: callsOf(row.joined) } : {}),
      deliveries: (row.deliveries ?? []).map(({ id, from, text, result }) => ({ id: idOf(id), from, text, ...(result === undefined ? {} : { result }) })),
      ...(row.parent ? { parent: parentOf(row) } : {}),
    };
  }
  return JSON.parse(JSON.stringify(out).split(runId).join(RUN)) as Record<string, TurnRow<CallReply | TurnCode>>;
}
