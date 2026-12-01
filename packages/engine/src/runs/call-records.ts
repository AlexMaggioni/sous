// What each call of a run recorded on its journal row about the protocol: the calls its agent made
// to sous's tools, the calls of a session the person stepped into, its recoveries, the program's own
// subagents, what the queue delivered and the parent of a child's row. The page reads them by the
// call's scope and index. A call that failed before it wrote its row has them on its step. Read
// only.

import type { RecordedCall, Recoveries, SessionRef, SubagentRecord } from "../protocol/calls.js";
import type { Delivery, QueuedMessage } from "../protocol/queue.js";
import type { HomePaths } from "./home.js";
import { storedMessages } from "./persistence/message-store.js";
import { childEntries } from "./persistence/child-lines.js";
import { childFile, messageFile, readState } from "./store.js";

/** One call's record, by the run it ran in and its index there. */
export interface CallRecord {
  /** The run the call ran in: the run's id, or a nested run's. */
  scope: string;
  /** The `index` of the call's journal row, the `callIndex` of its step. */
  callIndex: number;
  toolCalls?: RecordedCall[];
  joined?: RecordedCall[];
  recoveries?: Recoveries;
  subagents?: SubagentRecord[];
  deliveries?: Delivery[];
  parent?: { session: SessionRef; turn: number };
}

type Recorded = Omit<CallRecord, "scope" | "callIndex">;

/** The fields a row or a step has of a call's record, the ones it does not have left unset. */
const fieldsOf = ({ toolCalls, joined, recoveries, subagents, deliveries, parent }: Recorded): Recorded => ({
  ...(toolCalls ? { toolCalls } : {}),
  ...(joined ? { joined } : {}),
  ...(recoveries ? { recoveries } : {}),
  ...(subagents ? { subagents } : {}),
  ...(deliveries ? { deliveries } : {}),
  ...(parent ? { parent } : {}),
});

/**
 * The record of each journal row of the run and of its nested runs, in the order the rows are
 * saved, the run's own first. A row's fields that it does not have stay unset. A step that failed
 * before its call wrote a row comes next, with what its call did before it failed, when it has
 * any. The joined calls whose call has no record yet come as joined calls of their turn, after its
 * own when it has some. A run with no saved state gives none.
 */
export function callRecords(paths: HomePaths, runId: string): CallRecord[] {
  const state = readState(paths, runId);
  if (!state) return [];
  const records = [...(state.journal ?? []), ...(state.nestedJournal ?? [])].map((row): CallRecord => ({ scope: row.scope ?? runId, callIndex: row.index, ...fieldsOf(row) }));
  const find = (scope: string, callIndex: number) => records.find((one) => one.scope === scope && one.callIndex === callIndex);
  for (const step of state.agents) {
    const scope = step.scope ?? runId;
    const fields = fieldsOf(step);
    if (step.callIndex !== undefined && Object.keys(fields).length > 0 && !find(scope, step.callIndex)) records.push({ scope, callIndex: step.callIndex, ...fields });
  }
  for (const call of state.joining ?? []) {
    const { scope } = call.session;
    const record = find(scope, call.turn);
    if (record) record.joined = [...(record.joined ?? []), call];
    else records.push({ scope, callIndex: call.turn, joined: [call] });
  }
  return records;
}

/** A stored message that no turn read, and whether it came too late for any turn to read it. */
export interface UnreadMessage {
  message: QueuedMessage;
  /**
   * True for a child's message that its parent had not read when the parent's step ended without
   * halting, which the engine leaves to nobody (turns/children.ts, DESIGN "Children"). Such an end
   * writes `parent_ended` for each child of the parent that had not ended, so the message is late
   * when the child that sent it ended with or before one of those. A later send of the parent than
   * the one that started the child shows the same end when no such child was left.
   */
  late: boolean;
}

const sameSession = (a: SessionRef, b: SessionRef) => a.scope === b.scope && a.key === b.key;

/**
 * The messages of the run's store that no row of the run or of its nested runs lists as read, in
 * the store's order, each with whether it came too late for any turn to read it, such as a child's
 * result that came after its parent's step ended. A message a running turn read counts until that
 * turn's row is saved.
 */
export function unreadMessages(paths: HomePaths, runId: string): UnreadMessage[] {
  const records = callRecords(paths, runId);
  const read = new Set(records.flatMap((record) => (record.deliveries ?? []).map((message) => message.id)));
  const entries = childEntries(childFile(paths, runId));
  const agents = readState(paths, runId)?.agents ?? [];
  /** The send of `parent`'s session that its turn of this index belongs to. */
  const sendOf = (parent: SessionRef, turn: number) => agents.find((one) => (one.scope ?? runId) === parent.scope && one.label === parent.label && one.callIndex === turn)?.inSend?.send;
  const late = (message: QueuedMessage): boolean => {
    if (message.from.kind !== "child") return false;
    const name = message.from.session.label;
    const line = entries.flatMap((entry) => (entry.kind === "line" && entry.line.name === name && sameSession(entry.line.parent, message.to) ? [entry.line] : [])).at(-1);
    if (!line) return false;
    const siblings = new Set(entries.flatMap((entry) => (entry.kind === "line" && sameSession(entry.line.parent, line.parent) ? [entry.line.name] : [])));
    const end = entries.findIndex((entry) => entry.kind === "end" && entry.name === name);
    if (end >= 0 && entries.some((entry, at) => at >= end && entry.kind === "end" && entry.how === "parent_ended" && siblings.has(entry.name))) return true;
    const send = sendOf(line.parent, line.turn);
    return send !== undefined && agents.some((one) => (one.scope ?? runId) === line.parent.scope && one.label === line.parent.label && (one.inSend?.send ?? 0) > send);
  };
  return storedMessages(messageFile(paths, runId))
    .filter((message) => !read.has(message.id))
    .map((message) => ({ message, late: late(message) }));
}
