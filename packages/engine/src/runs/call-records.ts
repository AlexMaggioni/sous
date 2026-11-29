// What each call of a run recorded on its journal row about the protocol: the calls its agent made
// to sous's tools, the calls of a session the person stepped into, its recoveries, the program's own
// subagents, what the queue delivered and the parent of a child's row. The page reads them by the
// call's scope and index. A call that failed before it wrote its row has them on its step. Read
// only.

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
