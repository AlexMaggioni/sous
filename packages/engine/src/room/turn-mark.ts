// Where the answer of a room turn that gave way joins the transcript. The room takes such an answer
// at a round boundary, and which boundary depends on when the turn ended, which a replay cannot
// know. So the turn's row records it as `waited`: the count of the room's round boundaries the
// turn ended after. A resume hands the recorded count back to the room as it replays the row, and
// the room takes the answer at the same boundary, so the transcript keeps the order of the run.

/** A room turn's hooks, which the engine calls as it makes or replays the turn's row. */
export interface TurnMark {
  /** Called with the turn's result as its row is made. Gives the count to record, or undefined when the turn did not give way. */
  ended(result: unknown): number | undefined;
  /** Called with the recorded count as a resume replays the row. */
  replayed(waited: number): void;
}

/** The `waited` field of a live row: the count the turn's mark gives, when it gives one. */
export function waitedOf(mark: TurnMark | undefined, result: unknown): { waited?: number } {
  const waited = mark?.ended(result);
  return waited === undefined ? {} : { waited };
}

/** The `waited` field of a replayed row. It hands the recorded count to the turn's mark first. */
export function rewaited(mark: TurnMark | undefined, waited: number | undefined): { waited?: number } {
  if (waited === undefined) return {};
  mark?.replayed(waited);
  return { waited };
}

/** Whether a session's `mark` field is a turn mark. */
export const isTurnMark = (mark: unknown): mark is TurnMark =>
  typeof mark === "object" && mark !== null && typeof (mark as TurnMark).ended === "function" && typeof (mark as TurnMark).replayed === "function";
