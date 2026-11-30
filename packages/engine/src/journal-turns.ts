// A run's journal by session and turn, for a test that compares two runs of one script. Call
// indexes follow timing even in a run nobody cut off, so two runs are compared by session and
// turn, never by index (DESIGN "Resume and replay"). Each row goes under its scope, its session's
// key and the session's own turn count, from 1 in index order. It keeps the row's call hash, its
// result, its tool calls (tool, arguments and reply), its deliveries and its parent's
// scope, session and turn. It refuses an empty journal, so two runs that journaled nothing never
// compare equal. It leaves out what differs between two runs that did the same work: indexes,
// session ids, times, costs, the order number of a delivery, and the run id inside ids, which it
// writes as RUN.
//
// Internal: tests reach it through testing.ts, and sous's code never imports it.

import type { CallReply } from "./protocol/calls.js";
import type { JournalEntry } from "./workflow-result.js";

/** One row of a session's turn, without what differs from one run to the next. */
export interface TurnRow {
  hash: string;
  result: unknown;
  toolCalls: { tool: string; args: unknown; reply: CallReply }[];
  deliveries: { id: string; from: unknown; text: string; result?: unknown }[];
  /** The parent's scope, session key and turn count, on a child's row. The turn is null when no
   *  row of that session sits at the index the row names. */
  parent?: { scope: string; session: string; turn: number | null };
}

/** The placeholder that stands for the run id in every id and scope. */
export const RUN = "RUN";

/**
 * The rows of a run's journal keyed `<scope> <session key> #<turn>`, with `runId` written as RUN.
 * A row's session key is its session's key, else its call's label. Two journals that did the same
 * work give deeply equal objects, whatever order their calls took. It throws on an empty journal.
 */
export function journalByTurn(rows: readonly JournalEntry[], runId: string): Record<string, TurnRow> {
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
  const out: Record<string, TurnRow> = {};
  for (const row of sorted) {
    out[`${sessionOf(row)} #${turnOf.get(row)}`] = {
      hash: row.hash,
      result: row.result,
      toolCalls: (row.toolCalls ?? []).map((call) => ({ tool: call.tool, args: call.args, reply: call.reply })),
      deliveries: (row.deliveries ?? []).map(({ id, from, text, result }) => ({ id, from, text, ...(result === undefined ? {} : { result }) })),
      ...(row.parent ? { parent: parentOf(row) } : {}),
    };
  }
  return JSON.parse(JSON.stringify(out).split(runId).join(RUN)) as Record<string, TurnRow>;
}
