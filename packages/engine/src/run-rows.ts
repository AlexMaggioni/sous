// A run's rows: its journal, its nested runs' journal, its call rows and its resume seed. The
// manager hands it each row the run writes, and saves what `saved` returns. It also builds the
// rows a resumed run pairs with, through resume-rows.ts. Both sides read a journal row with the
// same rule, `isResult`. It also keeps each call a person's program makes in a session they
// stepped into with `sous join`: on the row of the call they stepped into, in `joined`, or, while
// that call has no row yet, in `joining`, which a save writes so a resumed run reads them back.
// It keeps each question the run waits on in `asking` until the question's call row comes, so a
// run whose process died has them (settleDeadSteps).
//
// Internal: not exported from index.ts.

import { isNestedScope } from "./resume-identity.js";
import { isResult, resumeRows, revisionSeed, unusedSeed, type ResumeRows } from "./resume-rows.js";
import type { AskingCall, PersistedResumeSeed, PersistedRunState, RunStatus } from "./runs/persistence/run-persistence.js";
import { deepFreeze } from "./strict-json.js";
import type { RecordedCall } from "./protocol/calls.js";
import type { JournalEntry, WorkflowCallRecord } from "./workflow-result.js";

/** The rows a save writes. */
export interface SavedRows {
  journal: JournalEntry[];
  /** The nested runs' journal rows, each under its child run id. */
  nestedJournal: JournalEntry[];
  calls: WorkflowCallRecord[];
  resumeSeed?: PersistedResumeSeed;
  /** The joined calls whose call has no journal row yet. */
  joining?: RecordedCall[];
  /** The questions the run waits on, while it runs. */
  asking?: AskingCall[];
}

/** A run's rows. Each row replaces the row of the same scope and index. */
export interface RunRows {
  /** Take a journal row of the run or of one of its nested runs. */
  journal(entry: JournalEntry): void;
  /**
   * Take a call row of the run or of one of its nested runs. A replay of the run's journal row at
   * the same index binds that row to this call. `phase` is the run's phase now, for a checkpoint.
   * It ends the wait on a question of the same scope and index.
   */
  call(record: WorkflowCallRecord, phase: string | undefined): void;
  /** Take a question the run now waits on, of the run when it names no scope. Its call row ends the wait. */
  asking(question: Omit<AskingCall, "scope"> & { scope?: string }): void;
  /** The run completed. Its root call rows are the ones this execution settled. */
  completed(calls: readonly WorkflowCallRecord[]): void;
  /** The rows a save writes at this status. It changes nothing. */
  saved(status: RunStatus): SavedRows;
  /** The call rows of the run's result: all but its nested runs'. */
  resultCalls(): WorkflowCallRecord[];
  /** The journal row of `scope` at `index`, if the run has one. */
  row(scope: string, index: number): JournalEntry | undefined;
  /**
   * Take a call of a joined session, under the row of its scope and `turn`: in that row's
   * `joined`, with a refused one counted in its recoveries, or in `joining` until the row comes.
   */
  join(call: RecordedCall): void;
  /**
   * The joined calls a turn of `scope` at `index` that goes on in session `sessionId` reads: those
   * of its own row, which a resumed turn the person stepped into has, after those of the latest
   * row before it in that session, the turn the person stepped into once it ended. In order.
   */
  joined(scope: string, index: number, sessionId: string): RecordedCall[];
}

/** What a run's joined sessions read and write of its rows. */
export type RunJournal = Pick<RunRows, "row" | "join" | "joined">;

/** A run's rows when it starts from saved rows, with the rows its first execution pairs with. */
export interface StartedRows {
  rows: RunRows;
  /** The rows of each scope the run pairs with. None when the run replays nothing. */
  resume?: ResumeRows;
  /** The first root steps the rows can replay, counted from step 0. */
  prefix: number;
}

/** The rows of a saved run that a reuse starts from. */
export interface SourceRows {
  /** The saved run. A run whose script changed is its own source. */
  sourceRunId: string;
  /** The journal rows of the run and of its nested runs. */
  journal: readonly JournalEntry[];
  calls: readonly WorkflowCallRecord[];
  seed?: PersistedResumeSeed;
  /** What a step pairs with a row on. */
  key: "inputs" | "hash";
}

/** The row fields of a saved run. */
export type SavedRunRows = Pick<PersistedRunState, "journal" | "nestedJournal" | "calls" | "resumeSeed" | "joining">;

/** A new run, with no rows. */
export function newRows(runId: string): RunRows {
  return createRows({ runId });
}

/**
 * A new run that reuses a saved run. Its seed holds the source's own rows, then the rows of the
 * source's seed that the source did not replay. The new run starts with no rows of its own. With
 * no source rows, the run replays nothing and starts empty.
 */
export function reuseRows(runId: string): StartedRows;
export function reuseRows(runId: string, source: SourceRows): StartedRows & { resume: ResumeRows };
export function reuseRows(runId: string, source?: SourceRows): StartedRows {
  if (!source) return { rows: createRows({ runId, reuse: true }), prefix: 0 };
  const { sourceRunId, journal, calls } = source;
  const seed = revisionSeed({ runId: sourceRunId, journal, calls, seed: source.seed });
  return {
    rows: createRows({ runId, seed, reuse: true }),
    resume: resumeRows({ runId, journal: [], calls: [], seed, key: source.key }),
    prefix: seedPrefix(seed),
  };
}

/**
 * The same run resumed with the same script. It pairs with its own rows, then with the rows its
 * seed still holds, on the kind and call hash. A call that takes one of its own rows keeps that
 * row's index (resume-source.ts), so a replay leaves each own row where it was.
 */
export function continueRows(runId: string, saved: SavedRunRows): { rows: RunRows; resume: ResumeRows } {
  const { journal, nestedJournal, calls } = ownSavedRows(runId, saved);
  const seed = unusedSeed(saved.resumeSeed, calls, runId);
  return {
    rows: createRows({
      runId, journal, nestedJournal, calls, seed, joining: [...(saved.joining ?? [])],
    }),
    resume: resumeRows({ runId, journal: [...journal, ...nestedJournal], calls, seed, key: "hash" }),
  };
}

/**
 * The same run resumed with a new script. The new version starts with no rows. Its seed holds
 * the rows of the version before, so a second pause keeps the steps the new version has not
 * reached.
 */
export function reviseRows(
  runId: string,
  saved: SavedRunRows,
  key: SourceRows["key"],
): StartedRows & { resume: ResumeRows } {
  const { journal, nestedJournal, calls } = ownSavedRows(runId, saved);
  return reuseRows(runId, { sourceRunId: runId, journal: [...journal, ...nestedJournal], calls, seed: saved.resumeSeed, key });
}

/** A saved run's latest rows of each scope and index, as the run reads them back. */
function ownSavedRows(runId: string, saved: SavedRunRows) {
  return {
    journal: latestRootRows(saved.journal ?? [], runId),
    nestedJournal: [...(saved.nestedJournal ?? [])],
    calls: [...latestRootRows(saved.calls ?? [], runId), ...latestNestedRows(saved.calls ?? [], runId)],
  };
}

interface Start {
  runId: string;
  journal?: JournalEntry[];
  nestedJournal?: JournalEntry[];
  calls?: WorkflowCallRecord[];
  seed?: PersistedResumeSeed;
  joining?: RecordedCall[];
  /** The run starts from another execution's rows, so a terminal save trims them. */
  reuse?: true;
}

function createRows(start: Start): RunRows {
  const { runId, seed } = start;
  let journal = start.journal ?? [];
  let nestedJournal = start.nestedJournal ?? [];
  let calls = start.calls ?? [];
  let joining = start.joining ?? [];
  let asking: AskingCall[] = [];
  const notAt = (scope: string, index: number) => (one: AskingCall) => one.scope !== scope || one.callIndex !== index;
  const isRoot = (scope: string | undefined) => scope === undefined || scope === runId;
  const rowAt = (scope: string, index: number) =>
    (isRoot(scope) ? journal : nestedJournal).find((row) => (row.scope ?? runId) === scope && row.index === index);
  const put = (entry: JournalEntry) => {
    if (isRoot(entry.scope)) journal = [...journal.filter((row) => row.index !== entry.index), entry];
    else nestedJournal = [...nestedJournal.filter((row) => !(row.scope === entry.scope && row.index === entry.index)), entry];
  };
  /** `entry` with `calls` after its joined calls, and the refused ones counted. */
  const withJoined = (entry: JournalEntry, made: readonly RecordedCall[]): JournalEntry => {
    if (made.length === 0) return entry;
    const refused = made.filter((one) => !one.reply.accepted).length;
    const counts = entry.recoveries ?? { refusedStops: 0, statusQuestions: 0, refusedCalls: 0 };
    const recoveries = refused ? { recoveries: { ...counts, refusedCalls: counts.refusedCalls + refused } } : {};
    return deepFreeze({ ...entry, joined: [...(entry.joined ?? []), ...made], ...recoveries });
  };

  /** A replay of the run's journal row at the same index binds the row to the call that replayed it. */
  const rebind = (record: WorkflowCallRecord, currentPhase: string | undefined) => {
    const source = journal.find((entry) => entry.index === record.index && entry.hash === record.hash);
    if (!source) return;
    const phase = record.kind === "checkpoint" ? currentPhase : source.call?.phase;
    const label = record.kind === "agent" ? record.label ?? source.call?.label ?? "agent" : "checkpoint";
    const rebound = deepFreeze({
      ...source,
      kind: record.kind,
      scope: runId,
      ...(source.session
        ? { session: { ...source.session, callIndex: record.index, label, ...(phase === undefined ? {} : { phase }) } }
        : {}),
      call: record.kind === "agent"
        ? { ...source.call, kind: "agent" as const, label, ...(phase === undefined ? {} : { phase }) }
        : { kind: "checkpoint" as const, label: "checkpoint" as const, phase },
    } satisfies JournalEntry);
    journal = latestRows([...journal.filter((entry) => entry.index !== record.index), rebound]);
  };

  return {
    journal(entry) {
      const scope = entry.scope ?? runId;
      // A row that replaces one keeps its joined calls. The calls that came before the row move in.
      const kept = entry.joined ? entry : { ...entry, ...pick(rowAt(scope, entry.index)?.joined) };
      const mine = (one: RecordedCall) => one.session.scope === scope && one.turn === entry.index;
      const pending = joining.filter(mine);
      joining = joining.filter((one) => !mine(one));
      put(withJoined(kept, pending));
    },
    call(record, phase) {
      asking = asking.filter(notAt(record.scope ?? runId, record.index));
      if (isRoot(record.scope)) {
        if (record.origin === "journal-replay" && record.outcome === "result") rebind(record, phase);
        calls = [...calls.filter((row) => isNestedScope(row.scope, runId) || row.index !== record.index), record];
      } else {
        calls = [...calls.filter((row) => !(row.scope === record.scope && row.index === record.index)), record];
      }
    },
    asking({ scope = runId, callIndex, hash, path }) {
      asking = [...asking.filter(notAt(scope, callIndex)), { scope, callIndex, hash, ...(path === undefined ? {} : { path }) }];
    },
    completed(rootCalls) {
      calls = [...rootCalls, ...latestNestedRows(calls, runId)];
    },
    saved(status) {
      const terminal = status !== "running" && status !== "pending";
      const rows: SavedRows = terminal && start.reuse
        ? trimmed(runId, status, { journal, nestedJournal, calls, resumeSeed: seed })
        : { journal, nestedJournal, calls, resumeSeed: seed };
      // A completed run has no later steps to replay, whether or not it started as a reuse.
      if (status === "completed" || rows.resumeSeed === undefined) delete rows.resumeSeed;
      // A run that ended has no call left to take the joined calls.
      if (!terminal && joining.length) rows.joining = joining;
      // A run that ended waits on no question.
      if (!terminal && asking.length) rows.asking = asking;
      return rows;
    },
    resultCalls() {
      return calls.filter((row) => !isNestedScope(row.scope, runId));
    },
    row: rowAt,
    join(call) {
      const row = rowAt(call.session.scope, call.turn);
      if (row) put(withJoined(row, [call]));
      else joining = [...joining, call];
    },
    joined(scope, index, sessionId) {
      const at = (turn: number) => [...(rowAt(scope, turn)?.joined ?? []), ...joining.filter((one) => one.session.scope === scope && one.turn === turn)];
      const before = (isRoot(scope) ? journal : nestedJournal)
        .filter((row) => (row.scope ?? runId) === scope && row.index < index && row.session?.sessionId === sessionId)
        .reduce<number | undefined>((last, row) => (last === undefined || row.index > last ? row.index : last), undefined);
      return [...(before === undefined ? [] : at(before)), ...at(index)];
    },
  };
}

/**
 * What a terminal save keeps of a run that started from another execution's rows: its latest call
 * rows, by index; the run's journal rows that are still results; and the seed rows it did not
 * replay, with the run as their source while it can still resume.
 */
function trimmed(runId: string, status: RunStatus, rows: SavedRows): SavedRows {
  const rootCalls = latestRows(rows.calls.filter((row) => row.scope === runId));
  const calls = [...rootCalls, ...latestNestedRows(rows.calls, runId)];
  const callAt = new Map(rootCalls.map((row) => [row.index, row] as const));
  // A row with no call at its index comes from a run saved before call rows, at a step this run
  // did not reach yet.
  const journal = latestRows(rows.journal.filter((entry) => entry.scope === runId && isResult(entry, callAt.get(entry.index))));
  let seed = unusedSeed(rows.resumeSeed, calls, runId);
  if (status !== "completed" && seed) seed = deepFreeze({ ...seed, sourceRunId: runId });
  if (seed?.checkpointInjections) {
    // A checkpoint this run asked again is answered in its own rows.
    const asked = new Set(
      rootCalls.filter((row) => row.kind === "checkpoint").map((row) => `${row.hash}\u0000${row.inputsHash ?? ""}`),
    );
    const injections = seed.checkpointInjections.filter((injection) => !asked.has(`${injection.hash}\u0000${injection.inputsHash}`));
    if (injections.length !== seed.checkpointInjections.length) {
      const { checkpointInjections: _discarded, ...rest } = seed;
      seed = deepFreeze({ ...rest, ...(injections.length === 0 ? {} : { checkpointInjections: injections }) });
    }
  }
  return { journal, nestedJournal: rows.nestedJournal, calls, resumeSeed: seed };
}

/** A row's joined calls as a field, when it has some. */
function pick(joined: RecordedCall[] | undefined): Pick<JournalEntry, "joined"> {
  return joined ? { joined } : {};
}

/** The first root steps a seed and the old journal rows can replay, counted from step 0. */
function seedPrefix(seed: PersistedResumeSeed | undefined): number {
  const available = new Set([
    ...(seed?.candidates ?? [])
      .filter((candidate) => (candidate.call.scope ?? candidate.sourceRunId) === candidate.sourceRunId)
      .map((candidate) => candidate.recordedIndex),
    ...(seed?.checkpointInjections ?? []).map((injection) => injection.recordedIndex),
  ]);
  let prefix = 0;
  while (available.has(prefix)) prefix++;
  return prefix;
}

/** The latest row of each index, by index. */
function latestRows<T extends { index: number }>(rows: readonly T[]): T[] {
  const latest = new Map<number, T>();
  for (const row of rows) latest.set(row.index, row);
  return [...latest.values()].sort((a, b) => a.index - b.index);
}

/** The latest row of each index of the run itself, by index. A row with no scope is the run's. */
function latestRootRows<T extends { index: number; scope?: string }>(rows: readonly T[], runId: string): T[] {
  return latestRows(rows.filter((row) => row.scope === undefined || row.scope === runId));
}

/** The latest row of each nested run's index, by scope and then index. */
function latestNestedRows<T extends { index: number; scope?: string }>(rows: readonly T[], runId: string): T[] {
  const latest = new Map<string, T>();
  for (const row of rows) {
    if (isNestedScope(row.scope, runId)) latest.set(`${row.scope}\u0000${row.index}`, row);
  }
  return [...latest.values()].sort((a, b) =>
    a.scope === b.scope ? a.index - b.index : (a.scope as string) < (b.scope as string) ? -1 : 1);
}
