// The children of one run as they live in one worker (DESIGN "Children", "How a step ends"). A
// start the grant allows writes the child's line and launches the child at once, as a session of
// the run: each workflow of the run attaches the launcher that runs a child's turns as its own
// steps (turns/session.ts). The steps module asks here which call is a child's, for the child's stop
// and its row's `parent`, and for each session's grant, which holds the children that have not
// ended (steps/step-session.ts).
//
// A child's done report, its failure or its question to the person goes to its parent's queue,
// keyed by the child, its row and the event. A child that reported done stays the parent's, and a
// say to it gives it a new turn, as does a message that reached it while it ran. It ends when it
// fails or its parent's step ends, and then it is stopped, its own children with it, and a question
// it asked the person is withdrawn. A run that stops or pauses ends no child: its turn is stopped and
// nothing is written, for a resume.
//
// A step's hooks: a working report waits for the session's queue while a child of it runs, and goes
// on at once when none does. A done report waits for the children. The step's end ends them. A
// child's message the parent has not read when its step ends is late: it stays in the queue's file
// and the queue this driver gives never delivers it.
//
// A child's name is unique in the run: no session of any workflow of the run has it as its label.
// Each workflow claims its labels here as the script makes them. Nothing here does I/O: the run's
// child lines are the store the steps module gives, else a list in memory.

import type { ChildLine, RecordedCall, SessionRef } from "../protocol/calls.js";
import { childMessage, childRef, type ChildEnd, type ChildNews, type ChildStore, type StartState } from "../protocol/children.js";
import type { SessionGrant } from "../protocol/grants.js";
import type { QueueStore } from "../protocol/queue.js";
import { WORDS } from "../protocol/words.js";
import { rootRunId } from "../resume-identity.js";
import { CONTINUE_PROMPT } from "./status.js";

/** One run of a child's turns, as a workflow's sessions run it. */
export interface ChildLaunch {
  name: string;
  /** The child's session key (childRef). */
  key: string;
  /** The first turn's prompt: the line's prompt, or CONTINUE_PROMPT for a new turn after done. */
  prompt: string;
  model: string;
  effort?: string;
  cwd?: string;
  /** True for the child's first run: its session starts fresh. */
  first: boolean;
}

/** Runs a child's turns until it reports done, and gives its result. It throws when the child fails. */
export type ChildLauncher = (child: ChildLaunch) => Promise<unknown>;

/** What one step of a session asks of its children. */
export interface ChildHooks {
  /** The prompt after a working report: WORDS.newMessages once the queue holds something, or
   *  CONTINUE_PROMPT at once when no child of the session runs. */
  waitQueue(): Promise<string>;
  /** Waits until no child of the session runs. */
  settled(): Promise<void>;
  /** The step ended: its children end, and the ones that ran are stopped. */
  end(): Promise<void>;
  /** The step's agent asks the person. A child's parent hears it. Gives the call for the answer. */
  asked(): () => void;
  /** For a child's step, the signals its question carries: `withdrawn` aborts when the child ends,
   *  and the question goes; `stopped` aborts when the child is stopped, its end or its run's halt.
   *  A run that stops or pauses ends no child, so its question stays, for a resume. */
  signals(): { withdrawn: AbortSignal; stopped: AbortSignal } | undefined;
}

/** One workflow's part: the labels its script makes, its launcher, and its steps' hooks. */
export interface ChildScope {
  /** Records a label of the workflow. False when a child of the run has it. */
  claim(label: string): boolean;
  attach(launcher: ChildLauncher): void;
  /** The hooks of a step in the session `key` of this workflow. */
  of(key: string): ChildHooks;
}

/** A call the steps module runs for a child. */
export interface ChildCall {
  line: ChildLine;
  /** Aborts when the child ends. */
  signal: AbortSignal;
  /** The call's row index, which keys the child's next message to its parent. */
  ran(index: number | undefined): void;
}

export interface ChildDriver {
  /** The run's queue less the late messages, which reach nobody. Undefined with no queue. */
  queue: QueueStore | undefined;
  scope(runId: string, halting: () => boolean): ChildScope;
  /** The child whose turn this call is, by its run and session key. */
  childOf(call: { runId?: string; sessionKey?: string }): ChildCall | undefined;
  /** A session's grant: a child's own, or `base` with the session's children that have not ended. */
  grantFor(base: SessionGrant): SessionGrant;
  /** True when `label` names a child of `parent` that ended. */
  isEnded(parent: SessionRef, label: string): boolean;
  /** What a start in run `scope` meets of the run. */
  state(scope: string): Pick<StartState, "running" | "lineOf" | "nameTaken">;
  /** Writes the line and launches the child with its grant, folder and effort. */
  start(line: ChildLine, grant: SessionGrant, how: { effort?: string; cwd?: string }): void;
  /** AgentRunner.settled: a say the row accepted gives a done child it reached a new turn. */
  settled(scope: string, index: number, row?: { toolCalls?: readonly RecordedCall[] }): void;
  /** `sous stop --step` on a child of run `scope`: it ends "stopped", its own children end, and its
   *  parent's queue says why. False when no child of that name runs or rests done. */
  stop(scope: string, name: string): boolean;
}

interface Child {
  line: ChildLine;
  grant: SessionGrant;
  launch: Omit<ChildLaunch, "prompt" | "first">;
  /** running from its launch until its done report; ended once it failed or its parent's step ended; halted when the run stops. */
  state: "running" | "done" | "ended" | "halted";
  abort: AbortController;
  /** Aborted once it ended, never when the run stops: its question is withdrawn. */
  gone: AbortController;
  /** The index of its last row. */
  index: number;
  promise?: Promise<void>;
}

/** What one run holds: the labels its workflows made, its children by name, and each workflow's launcher. */
interface Run {
  labels: Set<string>;
  children: Map<string, Child>;
  scopes: Map<string, { launch?: ChildLauncher; halting: () => boolean }>;
  waiters: Set<() => void>;
}

/** How long a waiting step sleeps before it looks at the queue again, for a message another process stored. */
const POLL_MS = 200;

const CHILD_KEY = " child ";
const same = (a: SessionRef, b: SessionRef) => a.scope === b.scope && a.key === b.key;
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The run's child lines in memory, for a steps module given no store. */
function memoryStore(): ChildStore {
  const lines: ChildLine[] = [];
  const ends = new Set<string>();
  const byName = (name: string) => lines.find((line) => line.name === name);
  return {
    write: (line) => byName(line.name) ?? (lines.push(line), line),
    lineOf: (parent, name) => lines.find((line) => line.name === name && same(line.parent, parent)),
    byName,
    of: (parent) => lines.filter((line) => same(line.parent, parent)),
    ended: (name: string, _how: ChildEnd) => void (byName(name) && ends.add(name)),
    open: () => lines.filter((line) => !ends.has(line.name)),
  };
}

/** The children of the runs one steps module serves. Without a queue a child's messages go nowhere. */
export function createChildDriver(given: { store?: ChildStore; queue?: QueueStore }): ChildDriver {
  const store = given.store ?? memoryStore();
  // The ids of the messages that came too late: a child's message its parent had not read when its
  // step ended. They stay in the queue's file, and no step reads them.
  const late = new Set<string>();
  const queue: QueueStore | undefined = given.queue && {
    append: (message) => given.queue!.append(message),
    undelivered: (to) => given.queue!.undelivered(to).filter((message) => !late.has(message.id)),
    delivered: (ids) => given.queue!.delivered(ids),
  };
  const runs = new Map<string, Run>();
  const runOf = (scope: string): Run => {
    const root = rootRunId(scope);
    let run = runs.get(root);
    if (!run) runs.set(root, (run = { labels: new Set(), children: new Map(), scopes: new Map(), waiters: new Set() }));
    return run;
  };
  const notify = (run: Run) => {
    for (const waiter of [...run.waiters]) waiter();
  };
  const wake = (run: Run) =>
    new Promise<void>((done) => {
      const up = () => {
        clearTimeout(timer);
        run.waiters.delete(up);
        done();
      };
      const timer = setTimeout(up, POLL_MS);
      run.waiters.add(up);
    });
  const childrenOf = (parent: SessionRef) => [...runOf(parent.scope).children.values()].filter((child) => same(child.line.parent, parent));
  const running = (parent: SessionRef) => childrenOf(parent).filter((child) => child.state === "running").length;
  const haltingOf = (child: Child) => runOf(child.line.parent.scope).scopes.get(child.line.parent.scope)?.halting() ?? false;
  const childOfRef = (ref: SessionRef) => {
    if (!ref.key.startsWith(CHILD_KEY)) return undefined;
    const child = runOf(ref.scope).children.get(ref.key.slice(CHILD_KEY.length));
    return child && child.line.parent.scope === ref.scope ? child : undefined;
  };

  const ended = (child: Child, how: ChildEnd) => {
    child.state = "ended";
    store.ended(child.line.name, how);
    child.gone.abort();
  };

  const outcome = (child: Child, news: ChildNews) => {
    const run = runOf(child.line.parent.scope);
    if (child.state !== "running") return notify(run);
    if (haltingOf(child)) {
      child.state = "halted";
      return notify(run);
    }
    queue?.append(childMessage(child.line, news, child.index));
    if (news.event === "failed") ended(child, "failed");
    else if (queue && queue.undelivered(childRef(child.line.parent.scope, child.line.name)).length > 0) launch(child, CONTINUE_PROMPT, false);
    else child.state = "done";
    notify(run);
  };

  function launch(child: Child, prompt: string, first: boolean) {
    child.state = "running";
    child.abort = new AbortController();
    const launcher = runOf(child.line.parent.scope).scopes.get(child.line.parent.scope)?.launch;
    child.promise = (async () => {
      if (!launcher) throw new Error("this workflow cannot run a helper.");
      return launcher({ ...child.launch, prompt, first });
    })().then(
      (result) => outcome(child, { event: "done", ...(result === undefined || result === null ? {} : { result }) }),
      (error: unknown) => outcome(child, { event: "failed", reason: reason(error) }),
    );
  }

  /**
   * Ends the children of `parent`, and theirs: each one running is stopped, and each one not halted
   * gets its end line, which withdraws its question. The parent's unread messages from children
   * are late. Gives the stopped children's runs, which settle once their steps returned. A halted
   * child that asks the person keeps its question, for a resume: its wait unwinds as a pause does.
   */
  const endChildren = (parent: SessionRef, halted: boolean, waits: Promise<void>[]) => {
    if (!halted && queue) for (const message of queue.undelivered(parent)) if (message.from.kind === "child") late.add(message.id);
    for (const child of childrenOf(parent)) {
      const was = child.state;
      if (was !== "running" && (was !== "done" || halted)) continue;
      if (halted) child.state = "halted";
      else ended(child, "parent_ended");
      if (was === "running") {
        child.abort.abort();
        if (child.promise) waits.push(child.promise);
      }
      endChildren(childRef(child.line.parent.scope, child.line.name), halted, waits);
    }
  };

  const hooks = (parent: SessionRef): ChildHooks => {
    const run = runOf(parent.scope);
    // A child's step stops waiting once the child ended, as its turns stop.
    const halting = () => (run.scopes.get(parent.scope)?.halting() ?? false) || childOfRef(parent)?.abort.signal.aborted === true;
    return {
      async waitQueue() {
        if (childrenOf(parent).length === 0) return CONTINUE_PROMPT;
        for (;;) {
          if (halting()) return CONTINUE_PROMPT;
          if (queue && queue.undelivered(parent).length > 0) return WORDS.newMessages;
          if (running(parent) === 0) return CONTINUE_PROMPT;
          await wake(run);
        }
      },
      async settled() {
        while (!halting() && running(parent) > 0) await wake(run);
      },
      async end() {
        // A stopped child's own step ends its children as a step that stops: no end line, as the
        // child's parent wrote them.
        const waits: Promise<void>[] = [];
        endChildren(parent, halting(), waits);
        notify(run);
        await Promise.all(waits);
        notify(run);
      },
      asked() {
        const child = childOfRef(parent);
        if (!child || child.state !== "running") return () => {};
        queue?.append(childMessage(child.line, { event: "asked" }, child.index));
        notify(run);
        return () => {};
      },
      signals() {
        const child = childOfRef(parent);
        return child && { withdrawn: child.gone.signal, stopped: child.abort.signal };
      },
    };
  };

  return {
    scope(runId, halting) {
      const run = runOf(runId);
      const own = { halting };
      run.scopes.set(runId, own);
      return {
        claim(label) {
          run.labels.add(label);
          return !run.children.has(label) && store.byName(label) === undefined;
        },
        attach: (launcher) => void Object.assign(own, { launch: launcher }),
        of: (key) => hooks({ scope: runId, key, label: key.startsWith(CHILD_KEY) ? key.slice(CHILD_KEY.length) : key }),
      };
    },
    childOf(call) {
      const child = call.sessionKey === undefined ? undefined : childOfRef({ scope: call.runId ?? "run", key: call.sessionKey, label: "" });
      if (!child) return undefined;
      return {
        line: child.line,
        signal: child.abort.signal,
        ran: (index) => void (index !== undefined && (child.index = index)),
      };
    },
    grantFor(base) {
      const own = childOfRef(base.session);
      if (own) return own.grant;
      const live = childrenOf(base.session).filter((child) => child.state === "running" || child.state === "done");
      if (live.length === 0) return base;
      return { ...base, children: [...base.children, ...live.map((child) => childRef(child.line.parent.scope, child.line.name))] };
    },
    isEnded: (parent, label) => childrenOf(parent).some((child) => child.line.name === label && child.state === "ended"),
    state(scope) {
      const run = runOf(scope);
      return {
        running,
        lineOf: (parent, name) => store.lineOf(parent, name),
        nameTaken: (name) => run.labels.has(name) || run.children.has(name) || store.byName(name) !== undefined,
      };
    },
    start(line, grant, how) {
      const stored = store.write(line);
      const key = childRef(stored.parent.scope, stored.name).key;
      const child: Child = {
        line: stored,
        grant,
        launch: { name: stored.name, key, model: stored.model, ...(how.effort ? { effort: how.effort } : {}), ...(how.cwd ? { cwd: how.cwd } : {}) },
        state: "running",
        abort: new AbortController(),
        gone: new AbortController(),
        index: stored.turn,
      };
      runOf(stored.parent.scope).children.set(stored.name, child);
      launch(child, stored.prompt, true);
    },
    queue,
    settled(scope, _index, row) {
      for (const call of row?.toolCalls ?? []) {
        if (call.tool !== "say" || !call.reply.accepted || !call.message) continue;
        for (const ref of call.message.to) {
          const child = childOfRef(ref);
          if (child?.state === "done") launch(child, CONTINUE_PROMPT, false);
        }
      }
      notify(runOf(scope));
    },
    stop(scope, name) {
      const run = runOf(scope);
      const child = run.children.get(name);
      if (child?.state !== "running" && child?.state !== "done") return false;
      const was = child.state;
      queue?.append(childMessage(child.line, { event: "failed", reason: WORDS.child.stopped }, child.index));
      ended(child, "stopped");
      endChildren(childRef(child.line.parent.scope, name), false, []);
      if (was === "running") child.abort.abort();
      notify(run);
      return true;
    },
  };
}
