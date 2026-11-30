// The steps module. It turns a workflow's agent call into one step on Claude Code or Codex.
// It routes the step with routeStep, finds the program once per run, names the MCP servers, takes
// a slot, sets the time limit and runs the step. The prompt goes as written. runOnHarness
// (on-harness.ts) runs the step's turns on its program. Code steps never come here: the engine
// runs them.
// A test or the dry run gives `inner`, a runner of its own, and then no program starts.
// Every turn asks its program to stay open. A call that does not hold (StepRequest.hold), or that
// fails, closes it at its end. A held one stays open until release() or dispose().
// A turn holds its session (runs/session-hold.ts) while it runs, and waits while a person who
// stepped in with `sous join` holds it. join() hands a session to the person: a turn that runs
// in it stops once its program has the prompt, and ends as a "working" row, JOINED, so the step
// goes on with its next turn once the person leaves. Nothing else in the run stops. The calls the
// person's program made are in the journal (joined.ts). When their last report gives the step's
// value, that next turn ends with it and sends its program nothing, so it counts toward no limit.
// A turn with no turns left fails with STEP_LIMIT only when it would run its program.
// A start launches a child (turns/children.ts). Each turn of a child names its parent on its row,
// and stops when the child ends, as WORKFLOW_ABORTED, which ends the child's step without pausing
// the run.

import { createHarness, type FindOptions, type Found, type Harness as Adapter, type HarnessId, type Account } from "@sous-run/harnesses";
import { activityStep, type ActivityEntry, type ActivityStep, type OnActivity } from "./activity.js";
import type { SteeringBoard } from "./steering.js";
import type { AgentUsage, PlannedRequest, StepRequest } from "./agent-run.js";
import type { AgentRunner, ReplayedStep, StepAsk, StepRoute } from "./agent-runner.js";
import type { AgentSessionRef } from "../workflow-result.js";
import type { McpServerConfig } from "./mcp-config.js";
import { harnessName, routeStep, serversOf, stepModel, withHarness, type AgentLookup, type McpLookup, type RoutePlan } from "../agents.js";
import { stepLimitError, WorkflowError, WorkflowErrorCode } from "../errors.js";
import { hostStopError, type HostPause } from "../host-pause.js";
import type { SlotPool } from "../runs/slots.js";
import type { RecordedCall, StepEndpoint } from "../protocol/calls.js";
import type { QueueStore } from "../protocol/queue.js";
import type { ChildStore } from "../protocol/children.js";
import type { SessionGrant } from "../protocol/grants.js";
import type { Holder, SessionHolds } from "../runs/session-hold.js";
import { joinNotes, withNote } from "./answer.js";
import { runReporting } from "./run-reporting.js";
import { NO_USAGE, runOnHarness } from "./on-harness.js";
import { createStepSessions, grantOf } from "./step-session.js";
import { createChildDriver, type ChildDriver } from "../turns/children.js";
import { createDeliveries } from "./deliveries.js";
import { withHeard } from "./waiting-note.js";
import { joinedValue } from "./joined.js";
import { JOINED } from "../turns/status.js";

/** The runner a test or the dry run gives instead of the programs. It gets the planned step. */
export interface InnerRunner {
  run(prompt: string, request: PlannedRequest): Promise<unknown>;
  dispose?: () => Promise<void> | void;
}

export interface StepsOptions {
  /** The run's folder, for steps that don't name one. */
  cwd: string;
  inner?: InnerRunner;
  /** The agent cap. A dry run passes none. */
  slots?: SlotPool;
  /** The agents a step can name with `agentType`. */
  agents?: AgentLookup;
  /** The MCP servers a step can list with `mcp: [...]`. */
  mcp?: McpLookup;
  /** The account each harness's steps run as. None keeps the caller's login. */
  accounts?: Partial<Record<HarnessId, Account>>;
  /** Where to look for each program. With `inner` and no `programs`, no lookup runs. */
  programs?: (harness: HarnessId) => FindOptions;
  onSlot?: (event: { label?: string; state: "waiting" | "running" }) => void;
  /** Called once per program, before the first step that runs on it. */
  onProgram?: (found: { program: HarnessId; name: string; path: string; version?: string }) => void;
  /** Called when a step hits its program's usage limit, before the run pauses. */
  onLimit?: (event: { program: HarnessId; label?: string }) => void;
  /** Called once per step with what its program could not do as asked, such as a mode it lacks. */
  onNotes?: (event: { label?: string; notes: string[] }) => void;
  /** Called with the step's prompt, then with each thing its program does, as it happens. */
  onActivity?: OnActivity;
  /** The board each agent call opens on while its turn runs, so `sous tell` reaches it. */
  steering?: SteeringBoard;
  /** Asked before each agent step starts. A stop, such as the run's budget reached, makes the
   *  step throw AGENT_CANCELLED with the stop's pauseReason, and the run pauses on it. */
  gate?: () => HostPause | undefined;
  /** Called while an attempt of a step on a program runs, with the tokens it spent so far, and
   *  once more with `ended` when the attempt ends, failed or not. The program says when: Claude
   *  Code at each message, Codex at each token count it sends. A runner in place of the programs
   *  reports through the call's onUsage, and its tokens come only with `ended`. */
  onUsage?: (step: ActivityStep, usage: AgentUsage, ended?: boolean) => void;
  /** A note from `sous resume --note`. It goes to the first agent call that runs, or to the first
   *  with the label `step`, in one of the runs or nested runs `scopes` when given. */
  note?: StepsNote;
  /** The holds on sessions, so one process writes to a session at a time. Without them a turn
   *  waits for no one, and join() still stops a turn that runs. */
  holds?: SessionHolds;
  /** Called when a turn waits because a person holds its session, with who holds it. */
  onWait?: (event: { label?: string; sessionId: string; holder: Holder }) => void;
  /** The run's MCP endpoint, which serves each session its sous tools. A step on a program then
   *  ends on its agent's report (on-harness.ts). A step on `inner` does not use it. */
  endpoint?: StepEndpoint;
  /** Reads the journal's joined calls a turn of a scope and index reads in a session (RunJournal
   *  joined). It ends without its program when their last report gives the value (joined.ts). */
  joined?: (scope: string, index: number, sessionId: string) => readonly RecordedCall[] | undefined;
  /** The run's queue. A turn delivers its session's messages in its note block (deliveries.ts).
   *  Without it a turn delivers none. */
  queue?: QueueStore;
  /** The run's child lines, read and written by `start` and the children it launches. Without them
   *  the run keeps its lines in memory. A dry run gives none, and starts no child. */
  children?: ChildStore;
}

/** A turn that runs now in a session: its stop, whether its program has the prompt, and the pid
 *  of a `sous join` waiting for it. */
interface LiveTurn {
  stop: AbortController;
  delivered: boolean;
  joiner?: number;
}

/** A note a resume gives one agent call. `step` is a label, and `scopes` the runs or nested runs
 *  its calls may run in. `taken` is called when a call takes it. */
export interface StepsNote {
  text: string;
  step?: string;
  scopes?: string[];
  taken?: () => void;
}

/**
 * Which call gets the note: the first that asks and fits its step and scope. The call keeps it,
 * so its retries get it too. A call with no run or call index gets it only when it asks first.
 */
function noteTaker(note: StepsNote | undefined): (call: StepRequest) => string | undefined {
  let taker: string | undefined;
  let taken = false;
  return (call) => {
    if (!note) return undefined;
    const key = call.runId !== undefined && call.callIndex !== undefined ? `${call.runId}#${call.callIndex}` : undefined;
    if (taken) return key !== undefined && key === taker ? note.text : undefined;
    if (note.step !== undefined && call.label !== note.step) return undefined;
    if (note.scopes !== undefined && (call.runId === undefined || !note.scopes.includes(call.runId))) return undefined;
    taken = true;
    taker = key;
    note.taken?.();
    return note.text;
  };
}

/** How the step opened its program, for the host's copy of the session, so `sous join` opens it the same way. */
const launchOf = (step: RoutePlan, call: StepRequest) => ({
  ...(step.effort ? { effort: step.effort } : {}),
  ...(call.mode ? { mode: call.mode } : {}),
  ...(call.instructions ? { instructions: call.instructions } : {}),
  ...(step.mcp?.length ? { mcp: [...step.mcp] } : {}),
});

export interface Steps extends AgentRunner {
  route(ask: StepAsk): StepRoute;
  placeOf(agentType: string): "worktree" | undefined;
  release(sessionId: string): Promise<void>;
  /** Hand the session to the `sous join` with pid `pid` (see the head of this file). */
  join(runId: string, sessionId: string, pid: number): Promise<void>;
  /** `sous stop --step` on the helper `name` of run `runId` (ChildDriver.stop). False when no such helper runs or rests done. */
  stopChild(runId: string, name: string): boolean;
  /** The grant of the session `call` runs in, the one its sous tools check: its own `can`, or a
   *  helper's grant with its parent. Its `children` is empty, since `can` names none; the helpers the
   *  session starts are in the run's child lines, which the CLI reads at each call
   *  (runs/session-tokens.ts). */
  grantOf(call: ReplayedStep): SessionGrant;
  /** Waits for the steps in flight to settle, for DISPOSE_MS at most, and then closes every kept
   *  program. A step the host stopped settles for the engine before its program has closed. */
  dispose(): Promise<void>;
}

export function createSteps(options: StepsOptions): Steps {
  const { programs, programFor } = programsOf(options);
  const noteFor = noteTaker(options.note);
  // The children's driver keeps the late messages out of the queue the steps read. A message stored
  // for a turn that reported working and still runs steers the waiting note into it.
  const driver = createChildDriver({ ...(options.children ? { store: options.children } : {}), ...(options.queue ? { queue: withHeard(options.queue, (to) => sessions?.queued(to)) } : {}) });
  const deliveries = createDeliveries(driver.queue);
  const holds = options.holds;
  // The turns that run now, by session, and the sessions join() hands over between turns.
  const live = new Map<string, LiveTurn>();
  const handing = new Set<string>();
  const flying = inFlight();
  const sessions = options.endpoint && !options.inner ? createStepSessions(options.endpoint, options.steering, driver) : undefined;

  const run = async (prompt: string, call: StepRequest): Promise<unknown> => {
    const stop = (message: string) =>
      new WorkflowError(`step "${call.label ?? "agent"}": ${message}`, WorkflowErrorCode.INVALID_ARGUMENT, { recoverable: false, agentLabel: call.label });
    // The route comes from route() below, which the engine calls before it hashes the step.
    const { problem, plan: step } = call.route;
    if (problem) throw stop(problem);
    if (!step) throw stop("the step has no plan. The engine routes each step with route() before it runs it.");
    // A session stays on one program. A kept turn routed to another fails before any program runs.
    const keptOn = call.continueWithPrompt || call.inSession ? call.continueFromSession : undefined;
    const keptHarness = keptOn && (keptOn.backendId !== step.harness ? keptOn.backendId : keptOn.poolKey ?? keptOn.backendId);
    if (keptOn && keptHarness !== step.harness) {
      throw stop(`the session runs on ${keptHarness}, and this turn asks for ${step.harness}. A session stays on one program.`);
    }
    const limit = options.gate?.();
    if (limit) throw hostStopError(limit, call.label);
    const where = options.onActivity && activityStep(call.runId, call.callIndex, call.label);
    const report = where && ((entry: ActivityEntry) => options.onActivity!(where, entry));
    report?.({ kind: "prompt", text: prompt });

    const program = await programFor(step.harness);
    if (program && "problem" in program) throw stop(program.problem);

    const servers = serversOf(call, step, options.mcp, stop);

    // A turn that goes on in a session holds it from before its program starts. A fresh session,
    // or a fork's new one, is held once the program names it.
    const runKey = call.runId ?? "run";
    const resumes = call.continueFromSession && !call.fork ? call.continueFromSession.sessionId : undefined;
    const turn: LiveTurn = { stop: new AbortController(), delivered: false };
    let held: string | undefined;
    const enter = (sessionId: string) => {
      if (held !== undefined && held !== sessionId) {
        live.delete(held);
        holds?.release(runKey, held);
        held = undefined;
      }
      if (held === undefined && !holds?.take(runKey, sessionId, call.label)) held = sessionId;
      live.set(sessionId, turn);
    };
    let release: (() => void) | undefined;
    for (;;) {
      if (resumes) await free(options, handing, { runId: runKey, sessionId: resumes, label: call.label, signal: call.signal, onWait: call.onWait });
      if (options.slots) {
        options.onSlot?.({ label: call.label, state: "waiting" });
        release = await options.slots.acquire({ runId: call.runId, label: call.label }, call.signal);
        options.onSlot?.({ label: call.label, state: "running" });
      }
      if (!resumes) break;
      if (!handing.has(resumes) && !holds?.take(runKey, resumes, call.label)) {
        held = resumes;
        live.set(resumes, turn);
        break;
      }
      release?.();
      release = undefined;
    }
    // The person who stepped in has left, and their report may end the turn. A turn with no turns
    // left fails unless it does, since it would run the program.
    const value = resumes === undefined || call.callIndex === undefined ? undefined : joinedValue(call, options.joined?.(runKey, call.callIndex, resumes));
    if (value !== undefined || call.limits?.turnsLeft === 0) {
      if (held !== undefined) (live.delete(held), holds?.release(runKey, held));
      release?.();
      if (value === undefined) throw stepLimitError(call.label, "maxTurns", call.limits?.maxTurns);
      report?.({ kind: "note", text: "The person's report in the session ended the turn, so sous sent its program nothing." });
      call.onResultProvenance?.({ source: "live", sent: false });
      call.onRecord?.({ sent: false });
      call.onSessionOpen?.(call.continueFromSession!);
      return value;
    }
    // The step's time limit counts from here, once it holds a slot, not while it waits for one.
    const timeout = step.timeoutMs ? AbortSignal.timeout(step.timeoutMs) : undefined;
    // A turn the run stops, or that runs past its time limit, lets go of its session at once. Its
    // program may take longer to close, and a next attempt or a resume must not wait on it.
    const ends = [call.signal, timeout].filter((signal): signal is AbortSignal => signal !== undefined);
    const letGo = () => {
      if (held === undefined || turn.joiner !== undefined) return;
      if (live.get(held) === turn) live.delete(held);
      holds?.release(runKey, held);
      held = undefined;
    };
    for (const end of ends) end.addEventListener("abort", letGo, { once: true });
    // The program reports the session it opened, then again once it has the prompt.
    const opened = (ref: AgentSessionRef) => {
      if (ends.some((end) => end.aborted)) return;
      if (held !== ref.sessionId) enter(ref.sessionId);
      if (ref.delivered === false) return;
      turn.delivered = true;
      if (turn.joiner !== undefined) turn.stop.abort();
    };
    const launch = launchOf(step, call);
    const reported: StepRequest = {
      ...call,
      onSessionOpen: (ref) => {
        call.onSessionOpen?.({ ...ref, ...launch });
        opened(ref);
      },
    };
    // The resume's note goes to the first call that holds a slot, once the checks above let it run.
    // The turn's own note, then its session's messages, then the resume's note make one note, and
    // the engine records the note the turn is sent with (deliveries.ts).
    const resumeNote = noteFor(call);
    if (resumeNote !== undefined) report?.({ kind: "note", text: resumeNote });
    const queued = deliveries.take(call, !program || program.takesNote?.(prompt) !== false);
    const note = joinNotes(joinNotes(call.note, queued?.note), resumeNote);
    if (note !== undefined) call.onNote?.(note);

    const signals = [call.signal, timeout, turn.stop.signal].filter((signal): signal is AbortSignal => signal !== undefined);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    // The attempt's tokens so far. A program's go to onUsage as it runs. A runner's are kept for
    // the end of the attempt.
    const usageTo = options.onUsage;
    const usageStep = usageTo && activityStep(call.runId, call.callIndex, call.label);
    let spent: AgentUsage | undefined;
    const usage = usageStep && ((now: AgentUsage) => usageTo(usageStep, (spent = now)));
    const counted: StepRequest = usageStep
      ? {
          ...reported,
          onUsage: (now) => {
            spent = now;
            call.onUsage?.(now);
          },
        }
      : reported;
    let handed = false;
    try {
      const account = options.accounts?.[step.harness];
      if (options.inner) return await runInner(options.inner, withNote(prompt, note), counted, step, { signal, servers, account });
      const notesTo = options.onNotes;
      const onNotes = notesTo && ((notes: string[]) => notesTo({ label: call.label, notes }));
      const steering = options.steering && activityStep(call.runId, call.callIndex, call.label);
      const board = steering ? { board: options.steering!, call: steering } : undefined;
      return await runOnHarness(program ?? createHarness(step.harness), prompt, reported, step, { cwd: call.cwd ?? options.cwd, signal, servers, stop, account, onNotes, activity: report, board, usage, note, sessions, ...modelsOf(step, call) });
    } catch (error) {
      // The person stepped in. The program has closed, so the session is theirs now.
      if (turn.joiner !== undefined && turn.stop.signal.aborted && !call.signal?.aborted) {
        handed = handTo(runKey, held, turn.joiner);
        report?.({ kind: "note", text: "The person stepped into the session. The step goes on once they leave." });
        return { ...JOINED };
      }
      queued?.giveBack();
      if ((error as { code?: unknown } | undefined)?.code === WorkflowErrorCode.PROVIDER_USAGE_LIMIT) {
        options.onLimit?.({ program: step.harness, label: call.label });
      }
      if (timeout?.aborted && !call.signal?.aborted) {
        throw new WorkflowError(`timed out after ${Math.round(step.timeoutMs! / 1000)}s`, WorkflowErrorCode.AGENT_EXECUTION_ERROR, {
          recoverable: true,
          agentLabel: call.label,
        });
      }
      throw error;
    } finally {
      queued?.end();
      for (const end of ends) end.removeEventListener("abort", letGo);
      if (usageStep) usageTo!(usageStep, spent ?? NO_USAGE, true);
      if (held !== undefined) {
        if (live.get(held) === turn) live.delete(held);
        // A turn that ended before the person's join stopped it closes its kept program, and the
        // session goes to the person.
        if (!handed && turn.joiner !== undefined) {
          await closeKept(held);
          handed = handTo(runKey, held, turn.joiner);
        }
        if (!handed) holds?.release(runKey, held);
      }
      release?.();
    }
  };

  /** Give the session to the `sous join` with pid `joiner`. True when this process held it. */
  const handTo = (runId: string, sessionId: string | undefined, joiner: number): boolean => {
    if (sessionId === undefined) return false;
    holds?.give(runId, sessionId, joiner);
    return true;
  };

  async function join(runId: string, sessionId: string, pid: number): Promise<void> {
    const running = live.get(sessionId);
    if (running) {
      running.joiner = pid;
      if (running.delivered) running.stop.abort();
      return;
    }
    // Between two turns: close the program the step kept open, then hand the session over. A turn
    // that starts meanwhile waits in free().
    handing.add(sessionId);
    try {
      await closeKept(sessionId);
      holds?.give(runId, sessionId, pid);
    } finally {
      handing.delete(sessionId);
    }
  }

  /** Closes the session's kept program on each program found, or every kept one, with its endpoint session. */
  const closeKept = async (sessionId?: string) => {
    sessions?.release(sessionId);
    await Promise.all(
      [...programs.values()].map(async (pending) => {
        const program = await pending.catch(() => undefined);
        if (program && !("problem" in program)) await program.release(sessionId);
      }),
    );
  };

  return {
    route: (ask) => routeStep(options.agents, ask),
    placeOf: (agentType) => options.agents?.agents.get(agentType)?.place,
    run: (prompt, call) => flying.track(asChild(driver, call, (request) => run(prompt, request))),
    settled(scope, index, row) {
      deliveries.settled(scope, index, row);
      driver.settled(scope, index, row);
    },
    children: { scope: driver.scope },
    release: (sessionId) => closeKept(sessionId),
    join,
    stopChild: (runId, name) => driver.stop(runId, name),
    grantOf(call) {
      const base = grantOf(call).grant;
      return { ...driver.grantFor(base), children: base.children };
    },
    async dispose() {
      await flying.settled();
      await closeKept();
      await options.inner?.dispose?.();
    },
  };
}

/** How long dispose() waits for the steps in flight, in ms. A stopped Claude Code step gets SIGKILL
 *  after 5 s (harnesses' claude/run.ts). A stopped Codex step waits up to 10 s for its turn, then
 *  2 s to unsubscribe and 2 s for its server to exit (codex/run.ts, codex/rpc.ts): 14 s. */
const DISPOSE_MS = 20_000;

/** The steps in flight, and a wait for them to settle. */
function inFlight() {
  const runs = new Set<Promise<unknown>>();
  return {
    track(run: Promise<unknown>): Promise<unknown> {
      runs.add(run);
      const drop = () => runs.delete(run);
      run.then(drop, drop);
      return run;
    },
    async settled() {
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise((done) => (timer = setTimeout(done, DISPOSE_MS)));
      await Promise.race([Promise.allSettled([...runs]), late]).finally(() => clearTimeout(timer));
    },
  };
}

/** The programs a run's steps find, each found and checked once per run, and the call that finds one. */
function programsOf(options: StepsOptions) {
  const lookup = options.programs ?? (options.inner ? undefined : () => ({}));
  const programs = new Map<HarnessId, Promise<Adapter | { problem: string }>>();

  /** Find the harness's program and check its version, once per run. */
  async function prepare(harness: HarnessId, where: FindOptions): Promise<Adapter | { problem: string }> {
    const finder = createHarness(harness, where);
    const found: Found = finder.find();
    if ("problem" in found) return { problem: found.problem };
    const { version, problem } = await finder.version(found.path);
    options.onProgram?.({ program: harness, name: harnessName(harness), path: found.path, ...(version ? { version } : {}) });
    if (problem) return { problem };
    // Every later step runs on this same file.
    return createHarness(harness, { path: found.path, env: {}, usualDirs: [] });
  }

  function programFor(harness: HarnessId): Promise<Adapter | { problem: string }> | undefined {
    if (!lookup) return undefined;
    let pending = programs.get(harness);
    if (!pending) programs.set(harness, (pending = prepare(harness, lookup(harness))));
    return pending;
  }
  return { programs, programFor };
}

/**
 * Runs a call, and a child's call as the child's: its row names its parent, and the turn stops when
 * the child ends, as WORKFLOW_ABORTED, which ends the child's step without pausing the run.
 */
async function asChild(driver: ChildDriver, call: StepRequest, run: (call: StepRequest) => Promise<unknown>): Promise<unknown> {
  const child = driver.childOf(call);
  if (!child) return run(call);
  call.onRecord?.({ parent: { session: child.line.parent, turn: child.line.turn } });
  const ended = () => new WorkflowError(`helper agent "${child.line.name}" ended`, WorkflowErrorCode.WORKFLOW_ABORTED, { recoverable: false, agentLabel: call.label });
  if (child.signal.aborted) throw ended();
  try {
    return await run({ ...call, signal: call.signal ? AbortSignal.any([call.signal, child.signal]) : child.signal });
  } catch (error) {
    if (child.signal.aborted && !call.signal?.aborted) throw ended();
    throw error;
  }
}

/** The model the step's program takes, and the one its record names: the model, or the harness
 *  alone when the step picks none. */
function modelsOf(step: RoutePlan, call: StepRequest): { model?: string; named?: string } {
  const model = stepModel(step.model);
  if (model) return { model, named: withHarness(step.harness, model) };
  return step.model && step.model !== call.route.requested ? { named: withHarness(step.harness, step.model) } : {};
}

/** Wait until nobody holds the session and no hand-over to a person is under way. */
async function free(options: StepsOptions, handing: Set<string>, at: { runId: string; sessionId: string; label?: string; signal?: AbortSignal; onWait?: () => void }): Promise<void> {
  const { runId, sessionId, label, signal } = at;
  let told = false;
  for (;;) {
    signal?.throwIfAborted();
    const holder = options.holds?.held(runId, sessionId);
    if (!holder && !handing.has(sessionId)) return;
    // Another turn of this run may hold it too, such as a second send on one handle at once.
    if (holder?.by === "join" && !told) {
      options.onWait?.({ label, sessionId, holder });
      at.onWait?.();
      told = true;
    }
    await pause(options.holds?.pollMs ?? 250, signal);
  }
}

/** Wait `ms`, or until the signal aborts. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      done();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      fail(signal!.reason);
    };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

/** A test's or the dry run's runner gets the planned step with the engine's own fields, the account,
 *  `report` and `say`. The note goes apart from the prompt, in the request. It gets one call, with the
 *  step's schema, and its `report` ends the step. runReporting reads its value. */
async function runInner(
  inner: InnerRunner,
  { prompt, note }: { prompt: string; note?: string },
  call: StepRequest,
  step: RoutePlan,
  given: { signal?: AbortSignal; servers: McpServerConfig[]; account?: Account },
): Promise<unknown> {
  const { signal, servers, account } = given;
  const { route, model: _model, callIndex: _index, callHash: _hash, callPath: _path, callInputsHash: _inputs, note: _own, onNote: _onNote, ...rest } = call;
  const resolved = call.onModelResolved;
  const onModelResolved = resolved && ((id: string) => resolved(withHarness(step.harness, id)));
  if (step.model && step.model !== route.requested) onModelResolved?.(step.model);
  const request: PlannedRequest = {
    ...rest,
    ...(onModelResolved ? { onModelResolved } : {}),
    ...(step.model ? { model: step.model } : {}),
    ...(step.effort ? { effort: step.effort } : {}),
    ...(step.skills ? { skills: step.skills } : {}),
    ...(step.tools ? { toolNames: step.tools } : {}),
    ...(step.disallowedTools ? { disallowedToolNames: step.disallowedTools } : {}),
    ...(signal ? { signal } : {}),
    ...(servers.length ? { mcpServers: servers } : {}),
    ...(account ? { account } : {}),
    ...(note === undefined ? {} : { note }),
  };
  return runReporting(call, (tools) => inner.run(prompt, { ...request, ...tools }));
}

