// The calls of one scope, in the order the script makes them. A kind opens a slot for each
// call. The slot takes a recorded row through the scope's source and its index, then pairs the
// call with that row, and settles once. A call that took one of the run's own rows keeps that
// row's index. Any other call takes the next index of the scope's counter. Settling writes the call row and, for a result, the journal row.
// A kind arms its slot with the function that settles it when the run halts. From then until it
// settles, the ledger counts the call as unsettled and can interrupt it.
// The kinds keep their hash, their live run, their retries and their events.
//
// Internal: not exported from index.ts.

import { crashPoint } from "./crash-points.js";
import { deepFreeze } from "./strict-json.js";
import type {
  JournalEntry,
  WorkflowCallRecord,
  WorkflowResumeCallDecision,
  WorkflowResumeCallLiveReason,
  WorkflowResumeMatch,
} from "./workflow-result.js";

type IdentityField = "index" | "kind" | "hash" | "path" | "inputsHash" | "scope" | "settlementOrdinal";

/** One call a kind opens. */
export interface LedgerCall {
  kind: "agent" | "checkpoint";
  hash: string;
  inputsHash?: string;
  path?: string;
  /** An agent with a schema. Without one, an agent's empty text result does not replay. */
  hasSchema?: boolean;
  /** Fields the kind adds to its call row, after the ones above. */
  fields?: Partial<Omit<WorkflowCallRecord, IdentityField>>;
}

/** A call with its index. */
export interface OpenedCall extends LedgerCall {
  index: number;
}

/** A recorded call that a resumed call can take. */
export interface SourceRow {
  sourceRunId: string;
  recordedIndex: number;
  /** The recorded journal row. A replay returns its result. */
  entry: JournalEntry;
  /** The recorded call row, when the source has one. */
  call?: WorkflowCallRecord;
  /** A reuse run's seed held this answer to a question. */
  injected?: true;
}

export type Pairing<T> =
  | {
      action: "replay";
      row: SourceRow;
      /** What `accept` made of the row. */
      value: T;
      match: WorkflowResumeMatch;
      /** The row is in this run's journal already, at the index the call kept. */
      journaled: boolean;
    }
  | {
      action: "live";
      /** Absent when the scope has no source. */
      reason?: WorkflowResumeCallLiveReason;
      /** The recorded call that failed, when the call took one. Its session can go on. */
      failed?: { sourceRunId: string; recordedIndex: number };
    };

/** Where the calls of a scope find their recorded rows. */
export interface SourceScope {
  /** Takes the recorded row a call pairs with, as the call opens, in the order calls open. */
  take(call: LedgerCall): TakenRow;
}

/** The recorded row a call took, if any. */
export interface TakenRow {
  /** The index of the run's own row the call took, which the call keeps. Absent for any other
   *  call, which takes the scope's next index. */
  index?: number;
  /**
   * Pairs the call with the row. `accept` turns a row into the value a replay returns, and throws
   * when the row cannot replay.
   */
  pair<T>(call: OpenedCall, accept: (row: SourceRow) => T): Pairing<T>;
}

/**
 * The resume decisions of a run. Calls pair when they open, so the decisions come in call order.
 * A run that reports no decisions records none.
 */
export interface DecisionLog {
  /** Records a decision. A second decision for the same index is dropped. */
  decide(decision: WorkflowResumeCallDecision): void;
  decisions(): readonly WorkflowResumeCallDecision[];
}

export function createDecisionLog(input: {
  reports: boolean;
  onDecision?: (decision: WorkflowResumeCallDecision) => void;
}): DecisionLog {
  const decisions = new Map<number, WorkflowResumeCallDecision>();
  return {
    decide(decision) {
      if (!input.reports || decisions.has(decision.index)) return;
      const frozen = deepFreeze({ ...decision }) as WorkflowResumeCallDecision;
      decisions.set(frozen.index, frozen);
      input.onDecision?.(frozen);
    },
    decisions: () => [...decisions.values()],
  };
}

export type SettledCall = Omit<WorkflowCallRecord, IdentityField>;

export interface StepSlot {
  readonly index: number;
  /** The call row, once the call has settled. */
  readonly settled: WorkflowCallRecord | undefined;
  /** Pairs the call with a recorded row. A replay reports its decision, a live call reports it with `live`. */
  pair<T>(accept: (row: SourceRow) => T): Pairing<T>;
  /** Reports the live decision, when the source gave a reason. */
  live(reason: WorkflowResumeCallLiveReason | undefined): void;
  /**
   * Gives the slot the function that settles it when the run halts. The call counts as unsettled
   * from now until it settles. `terminalSafe` marks a call whose interruption lets the run retire
   * its pending activity. A slot arms once: a later arm does nothing.
   */
  arm(interrupt: () => void, terminalSafe: boolean): void;
  /** Runs the armed interrupt, unless the call has settled. An unarmed slot does nothing. */
  interrupt(): void;
  /**
   * Writes the call row, and the journal row when the call returned a result. A call settles
   * once: a later settle returns the first row and writes nothing.
   */
  settle(terminal: SettledCall, entry?: JournalEntry): WorkflowCallRecord;
}

export interface StepLedger {
  open(call: LedgerCall): StepSlot;
  decisions(): readonly WorkflowResumeCallDecision[];
  /**
   * Interrupts every armed call that has not settled, in the order they armed. True when every
   * one of them was terminal-safe, and when there was none.
   */
  interruptUnsettled(): boolean;
  /** How many armed calls have not settled. */
  unsettled(): number;
}

export function createStepLedger(input: {
  /** The rows to pair with, or none. */
  source: SourceScope | undefined;
  log: DecisionLog;
  /** The scope's call sequence, shared by both kinds. It starts past the run's own rows. */
  counter: { next(): number };
  sink: {
    /** Adds the scope and settlement ordinal, keeps the row and reports it. */
    call(record: Omit<WorkflowCallRecord, "scope" | "settlementOrdinal">): WorkflowCallRecord;
    journal(entry: JournalEntry): void;
    /** Told once a call settles, with its journal row when it kept or replayed one. */
    settled?(index: number, entry?: JournalEntry): void;
  };
  /** Told when a call arms and when an armed call settles, such as a count a pause drains. */
  unsettled?: { armed(): void; settled(): void };
}): StepLedger {
  const { source, log, sink } = input;
  // The armed calls that have not settled, in arm order, with their terminal-safe flag.
  const armed = new Map<() => void, boolean>();
  return {
    decisions: () => log.decisions(),
    interruptUnsettled() {
      const terminalSafe = [...armed.values()].every(Boolean);
      for (const interrupt of [...armed.keys()]) interrupt();
      return terminalSafe;
    },
    unsettled: () => armed.size,
    open(call) {
      const taken = source?.take(call);
      const index = taken?.index ?? input.counter.next();
      const opened: OpenedCall = { ...call, index };
      let settled: WorkflowCallRecord | undefined;
      let interrupt: (() => void) | undefined;
      // The recorded row a replay returns, which a resume of the same run does not journal again.
      let replayed: JournalEntry | undefined;
      const slotInterrupt = () => {
        if (!settled) interrupt?.();
      };

      return {
        index,
        get settled() {
          return settled;
        },
        arm(onInterrupt, terminalSafe) {
          if (interrupt || settled) return;
          interrupt = onInterrupt;
          armed.set(slotInterrupt, terminalSafe);
          input.unsettled?.armed();
        },
        interrupt: slotInterrupt,
        pair(accept) {
          if (!taken) return { action: "live" };
          const pairing = taken.pair(opened, accept);
          if (pairing.action === "replay") {
            replayed = pairing.row.entry;
            log.decide({
              index,
              kind: call.kind,
              action: "replayed",
              sourceRunId: pairing.row.sourceRunId,
              recordedIndex: pairing.row.recordedIndex,
              match: pairing.match,
              ...(pairing.row.injected ? { checkpointInjected: true as const } : {}),
            });
          }
          return pairing;
        },
        live(reason) {
          if (reason) log.decide({ index, kind: call.kind, action: "live", reason });
        },
        settle(terminal, entry) {
          if (settled) return settled;
          if (armed.delete(slotInterrupt)) input.unsettled?.settled();
          settled = sink.call({
            index,
            kind: call.kind,
            hash: call.hash,
            ...(call.path !== undefined ? { path: call.path } : {}),
            ...(call.inputsHash !== undefined ? { inputsHash: call.inputsHash } : {}),
            ...call.fields,
            ...terminal,
          });
          if (entry && settled.outcome === "result") {
            crashPoint("journal", { label: entry.call?.label ?? "", ...(entry.scope === undefined ? {} : { scope: entry.scope }), index });
            sink.journal(entry);
          }
          sink.settled?.(index, settled.outcome === "result" ? entry ?? replayed : undefined);
          return settled;
        },
      };
    },
  };
}
