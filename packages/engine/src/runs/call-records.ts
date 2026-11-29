// What each call of a run recorded on its journal row about the protocol: the calls its agent made
// to sous's tools, the calls of a session the person stepped into, its recoveries, the program's own
// subagents, what the queue delivered and the parent of a child's row. The page reads them by the
// call's scope and index. Read only.

import type { RecordedCall, Recoveries, SessionRef, SubagentRecord } from "../protocol/calls.js";
import type { Delivery } from "../protocol/queue.js";
import type { HomePaths } from "./home.js";
import { readState } from "./store.js";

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

/**
 * The record of each journal row of the run and of its nested runs, in the order the rows are
 * saved, the run's own first. A row's fields that it does not have stay unset. The joined calls
 * whose call has no row yet come as joined calls of their turn, after its row's own when it has
 * one. A run with no saved state gives none.
 */
export function callRecords(paths: HomePaths, runId: string): CallRecord[] {
  const state = readState(paths, runId);
  if (!state) return [];
  const records = [...(state.journal ?? []), ...(state.nestedJournal ?? [])].map(({ scope, index, toolCalls, joined, recoveries, subagents, deliveries, parent }): CallRecord => ({
    scope: scope ?? runId,
    callIndex: index,
    ...(toolCalls ? { toolCalls } : {}),
    ...(joined ? { joined } : {}),
    ...(recoveries ? { recoveries } : {}),
    ...(subagents ? { subagents } : {}),
    ...(deliveries ? { deliveries } : {}),
    ...(parent ? { parent } : {}),
  }));
  for (const call of state.joining ?? []) {
    const { scope } = call.session;
    const record = records.find((one) => one.scope === scope && one.callIndex === call.turn);
    if (record) record.joined = [...(record.joined ?? []), call];
    else records.push({ scope, callIndex: call.turn, joined: [call] });
  }
  return records;
}
