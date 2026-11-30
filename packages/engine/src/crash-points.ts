// The test hooks at the crash points of ACCEPTANCE's crash matrix (QA layer 4). A test loads one
// into a worker process, and the hook kills that worker at the point it names, so the test can
// resume the run and compare its journal with that of a run nobody cut off. The engine calls
// crashPoint at each point. With no hook set, which is always so outside a test, a call does
// nothing.
//
// - "journal": a call settled with a result, its call row is written, and its journal row is not
//   yet: "after a report, before the journal write" (step-ledger.ts).
// - "delivery": a turn whose note block carried messages ended, so the note reached the program,
//   and the row that records the delivery is not yet kept: "during a delivery"
//   (steps/deliveries.ts).
// - "store": the message store wrote one recipient's entry of a message durably, and the entries
//   after it are not yet written: a say to several recipients, torn
//   (runs/persistence/message-store.ts). The label is the recipient's, and the ids hold the entry's.
//
// The point "between a child's line and its launch" has its own hook, onChildLine in
// turns/children.ts. "Before a report" and "during a join" need none: the test kills the worker by
// its pid while the stand-in holds its turn, or while the person is in the session.
//
// Internal: tests reach it through testing.ts. Nothing here does I/O.

/** The crash points that have a hook here. */
export type CrashPointName = "journal" | "delivery" | "store";

/** Where the engine is at a crash point: the call's label, run and index, at "delivery" the ids of
 *  the messages the turn's note carried, and at "store" the id of the entry written. */
export interface CrashPointDetail {
  label: string;
  scope?: string;
  index?: number;
  ids?: readonly string[];
}

let hook: ((name: CrashPointName, detail: CrashPointDetail) => void) | undefined;

/** Sets the test's hook, called at each crash point the engine reaches, or clears it with undefined. */
export function onCrashPoint(next: ((name: CrashPointName, detail: CrashPointDetail) => void) | undefined): void {
  hook = next;
}

/** The engine reached crash point `name`: calls the test's hook, if one is set. */
export function crashPoint(name: CrashPointName, detail: CrashPointDetail): void {
  hook?.(name, detail);
}
