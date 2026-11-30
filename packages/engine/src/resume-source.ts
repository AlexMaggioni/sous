// Where a resumed run's calls find their recorded rows (DESIGN "Resume and replay"). The n-th call
// with a key takes the n-th recorded row with it, from the scope's own rows first and then its
// seed's. A call that takes one of the run's own rows keeps that row's index: a replay is in the
// run's journal already, so the worker writes it once, where it was recorded, and a live call that
// took a failed row goes on in that row's session at the same index. Any other call takes the
// scope's next index, which starts past the highest own row, so a live call never takes a replayed
// row's index. An agent's blank answer runs live.
//
// Internal: not exported from index.ts.

import { createPairing, type RecordedScope } from "./resume-pairing.js";
import type { ResumeRow } from "./resume-rows.js";
import type { SourceRow, SourceScope } from "./step-ledger.js";
import { readStatus } from "./turns/status.js";

/** True when a call that takes `row` keeps its index: one of the run's own rows, of any outcome. */
const keepsIndex = (row: ResumeRow) => row.own === true || row.here === true;

/** The first index a call that takes none of the run's own rows gets: past the highest own row. */
export function firstFreeIndex(scope: RecordedScope<ResumeRow> | undefined): number {
  return (scope?.rows ?? []).reduce((next, row) => (keepsIndex(row) ? Math.max(next, row.index + 1) : next), 0);
}

/** The source of a scope's rows, or of none. */
export function occurrenceSource(scope: RecordedScope<ResumeRow> | undefined): SourceScope {
  const pairNext = createPairing(scope ?? { rows: [], key: "hash" });
  return {
    take(call) {
      const paired = pairNext({ ...call, index: -1 });
      const taken = paired.row;
      return {
        ...(taken && keepsIndex(taken) ? { index: taken.index } : {}),
        pair(opened, accept) {
          if (paired.action === "live" || !paired.row.entry) {
            return {
              action: "live",
              reason: "not-recorded",
              ...(taken ? { failed: { sourceRunId: taken.sourceRunId, recordedIndex: taken.index } } : {}),
            };
          }
          const { row } = paired;
          if (opened.kind === "agent" && isBlankRecordedAnswer(row.entry!.result, opened.hasSchema)) {
            return { action: "live", reason: "empty-output" };
          }
          const sourceRow: SourceRow = {
            sourceRunId: row.sourceRunId,
            recordedIndex: row.index,
            entry: row.entry!,
            ...(row.call ? { call: row.call } : {}),
            ...(row.injected ? { injected: true as const } : {}),
          };
          return { action: "replay", row: sourceRow, value: accept(sourceRow), match: "occurrence", journaled: row.own === true };
        },
      };
    },
  };
}

/** A recorded answer with no text, on a step with no schema: blank text, or a done status whose result is blank. */
function isBlankRecordedAnswer(result: unknown, hasSchema: boolean | undefined): boolean {
  const status = readStatus(result);
  const text = status?.status === "done" ? status.result : result;
  return hasSchema !== true && typeof text === "string" && text.trim().length === 0;
}
