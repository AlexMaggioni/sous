// The loop of a run: who works next, each member's turns, and the handoff tool's rules.
//
// - A member works when messages wait for it, unread, and the turn of each one's sender has ended,
//   or when its work was cut and goes on. Its work is turns in one session until a turn holds an
//   accepted handoff. A turn that ends without one is followed by CONTINUE in the same session.
// - A fresh member starts a new session for each piece of work, and the new session gets the brief.
//   The setup member never gets it: it readies the worktree, and its handoff to the start member
//   brings the brief to the team.
// - An accepted handoff is written when the tool is called. Its receiver starts only after the
//   sender's turn ends.
// - A message from the person to a member whose turn runs is steered into that turn.
// - The person can hold a member's session (sous join). A running turn of it is cut once its
//   program has the prompt, the program is closed, and no turn of the member starts until the
//   person lets go.
// - A turn cut by a stop, a hold or a usage limit leaves goOn set, so the member's next turn is
//   `Continue the task.` in its session. A usage limit waits for its reset inside the work.
// - A member may start helpers with the tool start, unless it sets `helpers: false`. The loop sends
//   each helper's ending to its starter as a message from the helper. A member whose turn ends with
//   no handoff and no waiting message while its helpers run stops working, marked waits, and goes
//   on when a helper's message comes, instead of being told to continue.
// - A question to the person from a helper run's member goes to the member that started the run,
//   unless its route needs approval. The starter's loop sends each one on, once, as a message from
//   the helper.
// - A message to done, once its sender's turn ended, ends the run. With nothing running, nothing
//   held and no helper pending, the loop is idle, and the worker decides whether the run waits for
//   the person.

import { randomUUID } from "node:crypto";
import type { Harness, HarnessFailure, Steer, Step } from "@sous-run/harnesses";
import { runCommand } from "./command.js";
import type { Endpoint, HandoffArgs, StartArgs } from "./endpoint.js";
import { commandEnv, runEnv } from "./env.js";
import { deliverHelpers, forwardQuestions, helperNotes, pendingHelpers, startHelper } from "./helpers.js";
import type { HomePaths } from "./home.js";
import { copyInto, gitPlace, makePlace, memberPlaceId, notesPath } from "./place.js";
import type { Asked, Offers } from "./settings.js";
import {
  alive,
  appendBrief,
  appendFailedCommand,
  appendMessage,
  appendNote,
  appendRefused,
  appendTranscript,
  locked,
  markRead,
  memberFolder,
  readMembers,
  readMessages,
  readRecord,
  readThread,
  updateMember,
  updateRecord,
  type MemberState,
  type Message,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { deliveredText, fromSentence, replies, systemWords, turnPrompt, type Reply } from "./words.js";
import { DONE, PERSON, SETUP } from "./workflow.js";

/** How a run's loop ended. idle: nothing runs, nothing is held, and no member has work. */
export type Outcome = { status: "done"; result: string } | { status: "idle" } | { status: "failed"; reason: string } | { status: "stopped" };

export interface LoopOptions {
  home: HomePaths;
  run: RunPaths;
  endpoint: Endpoint;
  /** The harness of a program, made once. */
  harness(program: "claude" | "codex"): Harness;
  /** What the programs offer, for the settings of a start call. The worker keeps each list for its life. */
  offers(asked: Asked): Promise<Offers>;
  signal: AbortSignal;
  /** The text of the run's notes file. */
  notes(): string;
}

/** How often the loop looks for tells and holds while turns run. */
const POLL_MS = 200;
/** How long after a usage limit's reset the member goes on, so the limit is surely over. */
const LIMIT_MARGIN_MS = 5_000;
/** How long to wait when the reset time has passed already. */
const LIMIT_PASSED_MS = 60_000;
/** How long to wait when the program gave no reset time. */
const LIMIT_UNKNOWN_MS = 30 * 60_000;

/** What the loop knows of one member while the run lives. */
interface Live {
  /** A turn runs now. */
  turn: boolean;
  /** The running work holds an accepted handoff. */
  handed: boolean;
  /** A handoff call is being checked. */
  checking: boolean;
  url?: string;
  token?: string;
  /** Cuts the running turn, or the wait for a usage limit, for a hold. */
  cut?: AbortController;
  /** The running turn's signal: the stop or the cut. */
  signal?: AbortSignal;
  /** The work may be cut now: its turn's program has the prompt, or it waits for a usage limit. */
  cuttable: boolean;
  /** Sends a message into the running turn. */
  send?: Steer;
  /** The steers sent into the running turn, until each has an outcome. */
  steering: Promise<void>[];
  /** The messages steered once, which are never steered again. */
  tried: Set<number>;
  /** The messages the running turn's prompt carries. */
  seqs: Set<number>;
}

const fresh = (): Live => ({ turn: false, handed: false, checking: false, cuttable: false, steering: [], tried: new Set(), seqs: new Set() });

/** True while the person holds the member's session from a sous join that lives. */
const held = (state: MemberState | undefined): boolean => state?.hold !== undefined && alive(state.hold.pid);

const agentOf = (record: RunRecord, name: string) => record.agents[name] ?? { program: "claude" as const };

/** Waits ms milliseconds, or less when the signal aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** True when a member has work to start or a hold to wait out, or a helper is pending, so the run must not end yet. */
export function hasWork(run: RunPaths): boolean {
  const record = readRecord(run)!;
  const members = readMembers(run);
  const unread = readMessages(run).filter((m) => !m.read);
  if (pendingHelpers(run).size > 0) return true;
  return Object.keys(record.team.members).some((name) => held(members[name]) || members[name]?.goOn === true || members[name]?.waits === true || unread.some((m) => m.to === name));
}

/** Runs the team until the run ends, fails, is stopped, or has nothing to do. */
export async function runLoop(options: LoopOptions): Promise<Outcome> {
  const { run, signal } = options;
  const record = readRecord(run)!;
  const names = Object.keys(record.team.members);
  const live = new Map<string, Live>(names.map((name) => [name, fresh()]));
  const jobs = new Map<string, Promise<unknown>>();
  let failure: string | undefined;

  for (;;) {
    if (signal.aborted || failure !== undefined) {
      await Promise.allSettled(jobs.values());
      return signal.aborted ? { status: "stopped" } : { status: "failed", reason: failure! };
    }
    const thread = readThread(run);
    const messages = thread.filter((item): item is Message => "seq" in item);
    const toDone = messages.find((message) => message.to === DONE && !jobs.has(message.from));
    if (toDone) {
      await Promise.allSettled(jobs.values());
      let result = deliveredText(toDone);
      if (thread.some((item) => "nobody" in item)) result += `\n\nNotes:\n${options.notes().trim() || "(The notes file is empty.)"}`;
      return { status: "done", result };
    }
    if (deliverHelpers(run) || forwardQuestions(run)) continue;
    const pending = pendingHelpers(run);
    const members = readMembers(run);
    let holding = false;
    for (const name of names) {
      const one = live.get(name)!;
      const state = members[name];
      if (held(state)) {
        holding = true;
        if (jobs.has(name)) {
          if (one.cuttable) one.cut?.abort();
        } else if (!state!.hold!.given) await give(name, record, state!, options);
        continue;
      }
      if (jobs.has(name)) {
        steer(name, one, messages, run, record.parent);
        continue;
      }
      const unread = messages.filter((m) => m.to === name && !m.read);
      // A member that waits for its helpers goes on once none is pending, as after any turn.
      const goesOn = state?.goOn === true || (state?.waits === true && !pending.has(name));
      if (!goesOn && (unread.length === 0 || unread.some((m) => jobs.has(m.from)))) continue;
      const job = work(name, record, one, options).then(
        () => jobs.delete(name),
        (error: unknown) => {
          jobs.delete(name);
          if (!signal.aborted) failure ??= `${name}: ${error instanceof Error ? error.message : String(error)}`;
        },
      );
      jobs.set(name, job);
    }
    if (jobs.size === 0 && !holding && pending.size === 0) return { status: "idle" };
    await Promise.race([...jobs.values(), pause(POLL_MS)]);
  }
}

/** Lets the person have a held member's session: closes the program a turn kept open for it. */
async function give(name: string, record: RunRecord, state: MemberState, options: LoopOptions): Promise<void> {
  if (state.sessionId) await options.harness(agentOf(record, name).program).release(state.sessionId);
  updateMember(options.run, name, (s) => {
    if (s.hold) s.hold.given = true;
  });
}

/**
 * Sends each new message from the person into the member's running turn, once. One that a member's
 * sous tell wrote goes with the sentence that names that member, and a blank line before its text.
 * parent is the run's parent, for that sentence.
 */
function steer(name: string, one: Live, messages: Message[], run: RunPaths, parent: RunRecord["parent"]): void {
  const send = one.send;
  if (!send || one.handed) return;
  for (const message of messages) {
    if (message.to !== name || message.from !== PERSON || message.read || one.seqs.has(message.seq) || one.tried.has(message.seq)) continue;
    one.tried.add(message.seq);
    const text = message.by ? `${fromSentence(message.by, parent)}\n\n${deliveredText(message)}` : deliveredText(message);
    const sent = send(text, randomUUID()).then(
      (outcome) => {
        if (outcome === "delivered") markRead(run, [message.seq], true);
      },
      // A steer that fails leaves the message unread, so the member's next turn carries it.
      () => {},
    );
    one.steering.push(sent);
  }
}

/** When the member goes on after a usage limit: a little after its reset. */
function limitEnd(resetAt: string | undefined): number {
  const reset = resetAt === undefined ? NaN : Date.parse(resetAt);
  if (Number.isNaN(reset)) return Date.now() + LIMIT_UNKNOWN_MS;
  return reset > Date.now() ? reset + LIMIT_MARGIN_MS : Date.now() + LIMIT_PASSED_MS;
}

/** One member's work: turns in its session until one holds an accepted handoff. */
async function work(name: string, record: RunRecord, one: Live, options: LoopOptions): Promise<void> {
  const { run, signal } = options;
  const member = record.team.members[name]!;
  const agent = agentOf(record, name);
  const harness = options.harness(agent.program);
  const before = readMembers(run)[name] ?? {};
  if (member.fresh && !before.goOn && !before.waits) {
    if (before.sessionId) await harness.release(before.sessionId);
    updateMember(run, name, (s) => {
      delete s.sessionId;
      s.briefed = false;
    });
  }
  if (!one.url) {
    const start = member.helpers === false ? {} : { start: async (args: StartArgs) => startTool(name, args, record, one, options) };
    Object.assign(one, options.endpoint.session({ handoff: (args) => handoff(name, args, record, one, options), ...start }));
  }
  one.handed = false;
  one.turn = true;
  // The member keeps its goOn and its wait for helpers until the change that counts its turn, so
  // a worker killed before that change leaves them, and the next worker goes on where this one was.
  updateMember(run, name, (s) => (s.handed = false));
  const goOn = (on: boolean): void => {
    updateMember(run, name, (s) => {
      if (on) s.goOn = true;
      else delete s.goOn;
    });
  };
  try {
    while (!one.handed) {
      const saved = readMembers(run)[name] ?? {};
      if (held(saved)) {
        // After the hold the member goes on in its session, so it no longer waits for helpers.
        updateMember(run, name, (s) => {
          s.goOn = true;
          delete s.waits;
        });
        return;
      }
      // Read at each turn, so a resume gets the file as it is now. A file that is gone fails the
      // run before the turn takes its messages, so a resume after the fix goes on as before. The
      // marker names the member, so a sous that its shell calls checks the member's sous: line.
      const env = { ...runEnv(record), SOUS_RUN_ID: run.id, SOUS_MEMBER: name };
      // The helpers first: a helper's message that comes after this look is in the waiting ones.
      const helping = pendingHelpers(run).has(name);
      const waiting = readMessages(run).filter((m) => m.to === name && !m.read);
      if (waiting.length === 0 && !saved.goOn && helping) {
        updateMember(run, name, (s) => (s.waits = true));
        return;
      }
      const folder = ownFolder(name, record, options);
      // A Codex member whose folder is in a git repository, a worktree or the project's own
      // checkout, reads that a git command that writes needs an escalated request there, and the
      // branch HEAD names.
      const codexGit = agent.program === "codex" ? gitPlace(folder) : undefined;
      const brief = record.setup && name === SETUP ? undefined : record.brief;
      const notes = { parent: record.parent, helpers: helperNotes(run, name, waiting, record.handsOff === true) };
      const shaped = turnPrompt(waiting, saved.briefed === true, brief, { goOn: saved.goOn === true, takesNote: (prompt) => harness.takesNote?.(prompt) ?? true, ...notes });
      const cut = new AbortController();
      const turnSignal = AbortSignal.any([signal, cut.signal]);
      Object.assign(one, { cut, signal: turnSignal, cuttable: false, seqs: new Set(shaped.seqs) });
      let sessionId = saved.sessionId;
      const step: Step = {
        prompt: shaped.prompt,
        cwd: folder,
        hold: true,
        protocol: {
          url: one.url!,
          token: one.token!,
          instructions: systemWords(name, member, notesPath(record.folder), { runId: run.id, overseer: name === record.overseer, starter: record.parent?.member, branch: record.branch, codex: agent.program === "codex", codexGit }),
        },
        signal: turnSignal,
        env,
      };
      if (shaped.note !== undefined) step.note = shaped.note;
      if (saved.sessionId) step.resume = saved.sessionId;
      const model = member.model ?? agent.model;
      const effort = member.effort ?? agent.effort;
      if (model) step.model = model;
      if (effort) step.effort = effort;
      if (agent.instructions) step.instructions = agent.instructions;
      if (agent.tools) step.tools = agent.tools;
      const ended = async () => {
        one.send = undefined;
        await Promise.all(one.steering.splice(0));
      };
      // Each line of the transcript carries its turn, so the page tells the running turn's lines
      // from the ones before it. The member runs from the same change, so the page never shows
      // it at work with the last turn's lines. The same change takes its goOn and its wait for
      // helpers: a worker killed before it leaves them, and one killed after finds it running.
      // Either way the next worker goes on with the turn.
      const turn = updateMember(run, name, (s) => {
        s.running = true;
        s.turn = (s.turn ?? 0) + 1;
        if (saved.goOn) delete s.goOn;
        delete s.waits;
      }).turn!;
      try {
        const result = await harness.run(step, {
          session: (id) => (sessionId = id),
          // The program has the prompt, so a resume of the session holds it: the messages are read.
          // One change saves the session, then marks them read. A worker killed between the two
          // leaves them unread, so a resume sends them again and none is lost.
          delivered: () => {
            locked(run, () => {
              updateMember(run, name, (s) => {
                if (sessionId) s.sessionId = sessionId;
                s.briefed = s.briefed === true || shaped.briefed;
              });
              markRead(run, shaped.seqs);
            });
            one.cuttable = true;
          },
          steer: (send) => (one.send = send),
          history: (entry) => appendTranscript(run, name, { turn, ...entry }),
        });
        await ended();
        locked(run, () => {
          updateMember(run, name, (s) => {
            s.sessionId = result.sessionId;
            s.briefed = s.briefed === true || shaped.briefed;
            s.turns = (s.turns ?? 0) + 1;
          });
          markRead(run, shaped.seqs);
        });
      } catch (error) {
        await ended();
        const failed = error as HarnessFailure;
        // A stop or a hold cut the turn. The member goes on in its session, unless it handed off.
        if (turnSignal.aborted) {
          goOn(!one.handed);
          return;
        }
        if (failed.failure?.kind === "usage_limit") {
          if (one.handed) return;
          goOn(true);
          const until = limitEnd(failed.failure.resetAt);
          updateRecord(run, (r) => (r.limit = { member: name, until: new Date(until).toISOString() }));
          one.cuttable = true;
          await pause(until - Date.now(), turnSignal);
          updateRecord(run, (r) => {
            if (r.limit?.member === name) delete r.limit;
          });
          if (turnSignal.aborted) return;
          continue;
        }
        goOn(!one.handed);
        throw new Error(failed.failure ? `${failed.message} (${failed.failure.kind})` : failed.message);
      }
    }
  } finally {
    one.turn = false;
    one.cuttable = false;
    updateMember(run, name, (s) => (s.running = false));
  }
}

/**
 * The start tool: starts a helper while the member's turn runs and has not handed off. The turn is
 * looked at again after sous asks the programs what they offer, since a stop may come meanwhile.
 */
async function startTool(name: string, args: StartArgs, record: RunRecord, one: Live, options: LoopOptions): Promise<Reply> {
  const refused = () => (!one.turn || one.signal?.aborted ? replies.startNoTurn() : one.handed ? replies.startAfterHandoff() : undefined);
  return refused() ?? startHelper(options.home, options.run, name, memberFolder(options.run, record, name), args, { offers: options.offers, refused });
}

/**
 * Where the member's turn runs. A member with `place: worktree` gets its worktree at its first turn,
 * branched from the run's folder as it is then, with the run's copies taken from that folder.
 * Outside a repository it works in the run's folder.
 */
function ownFolder(name: string, record: RunRecord, options: LoopOptions): string {
  const { run } = options;
  if (record.team.members[name]!.place !== "worktree") return record.folder;
  const saved = readMembers(run)[name]?.folder;
  if (saved !== undefined) return saved;
  const made = makePlace(memberPlaceId(record.id, name), record.folder, options.home.worktrees, "worktree");
  const missing = made.place === "worktree" ? copyInto(record.folder, made.folder, record.copy ?? []) : [];
  for (const path of missing) appendNote(run, `The run's folder has no ${path}, so sous did not copy it into the worktree of ${name}.`);
  updateMember(run, name, (s) => {
    s.folder = made.folder;
    if (made.branch) s.branch = made.branch;
  });
  return made.folder;
}

/** The member that sent the last message to `name`: where an overseer's answer goes by default. */
function askerOf(run: RunPaths, name: string): string | undefined {
  return readMessages(run)
    .filter((m) => m.to === name)
    .at(-1)?.from;
}

/** The handoff tool's rules, in order. A refusal leaves the turn going. */
async function handoff(name: string, args: HandoffArgs, record: RunRecord, one: Live, options: LoopOptions): Promise<Reply> {
  const { run } = options;
  const member = record.team.members[name]!;
  if (!one.turn) return replies.noTurn();
  if (one.handed) return replies.second();
  if (one.checking) return replies.busy();
  const message = typeof args.message === "string" ? args.message.trim() : "";
  if (!message) return replies.empty();
  let to = typeof args.to === "string" && args.to.trim() ? args.to.trim() : name === record.overseer ? askerOf(run, name) : member.next;
  if (to === undefined) return replies.noTarget(member);
  if (to !== PERSON && !Object.hasOwn(member.to, to)) return replies.outside(to, member);
  let approval = false;
  let overseen = false;
  let starter: string | undefined;
  if (to === PERSON) {
    // A route that needs approval always waits for the person. Otherwise, in a helper run, the
    // question goes to the member that started the run, which the starter's loop sends it to. Else
    // the overseer answers, or in a hands-off run nobody does.
    if (member.to[PERSON]?.approval) approval = true;
    else if (record.parent) starter = record.parent.member;
    else if (record.overseer && name !== record.overseer) [to, overseen] = [record.overseer, true];
    else if (record.handsOff) {
      appendRefused(run, name, message);
      return replies.nobody();
    }
  }
  const command = Object.hasOwn(member.to, to) ? member.to[to]!.run : undefined;
  let result: Message["command"];
  if (command) {
    const turnSignal = one.signal!;
    one.checking = true;
    try {
      result = await runCommand(command, {
        cwd: memberFolder(run, record, name),
        stdin: message,
        inputs: record.inputs,
        runId: record.id,
        env: commandEnv(record),
        signal: turnSignal,
        onStart: (pid) => updateMember(run, name, (s) => (s.commandPid = pid)),
      });
    } finally {
      one.checking = false;
      updateMember(run, name, (s) => delete s.commandPid);
    }
    // A stop or a hold cut the command, so it neither passed nor failed.
    if (turnSignal.aborted) return replies.cut(to);
    if (result.code !== 0) {
      appendFailedCommand(run, name, to, result);
      return replies.commandFailed(to, result);
    }
  }
  if (!one.turn) return replies.noTurn();
  const target = to;
  locked(run, () => {
    appendMessage(run, name, target, message, { command: result, approval });
    if (target === record.team.start) appendBrief(run, record);
    updateMember(run, name, (s) => (s.handed = true));
  });
  one.handed = true;
  if (approval) return replies.approval();
  if (starter !== undefined) return replies.starter(starter);
  return overseen ? replies.overseer() : replies.accepted(to);
}
