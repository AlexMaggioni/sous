// The loop of a run: who works next, each member's turns, and the handoff tool's rules.
//
// - A member works when a message waits for it, unread, and its sender's turn has ended. Its work
//   is turns in one session until a turn holds an accepted handoff. A turn that ends without one is
//   followed by CONTINUE in the same session.
// - A fresh member starts a new session for each piece of work, and the new session gets the brief.
// - An accepted handoff is written when the tool is called. Its receiver starts only after the
//   sender's turn ends.
// - A message to done, once its sender's turn ended, ends the run. With nothing running, a message
//   to the person leaves the run waiting for the person.

import type { Harness, HarnessFailure, Step } from "@sous-run/harnesses";
import { runCommand } from "./command.js";
import type { Endpoint, HandoffArgs } from "./endpoint.js";
import {
  appendFailedCommand,
  appendMessage,
  appendTranscript,
  markRead,
  readMembers,
  readMessages,
  readRecord,
  updateMember,
  type Message,
  type RunPaths,
  type RunRecord,
} from "./store.js";
import { deliveredText, replies, systemWords, turnPrompt, type Reply } from "./words.js";
import { DONE, PERSON } from "./workflow.js";

/** How a run's loop ended. */
export type Outcome = { status: "done"; result: string } | { status: "waiting" } | { status: "failed"; reason: string } | { status: "stopped" };

export interface LoopOptions {
  run: RunPaths;
  endpoint: Endpoint;
  /** The harness of a program, made once. */
  harness(program: "claude" | "codex"): Harness;
  signal: AbortSignal;
}

/** What the loop knows of one member while the run lives. */
interface Live {
  /** A turn runs now. */
  turn: boolean;
  /** The running turn holds an accepted handoff. */
  handed: boolean;
  /** A handoff call is being checked. */
  checking: boolean;
  url?: string;
  token?: string;
}

/** Runs the team until the run ends, waits for the person, fails or is stopped. */
export async function runLoop(options: LoopOptions): Promise<Outcome> {
  const { run, signal } = options;
  const record = readRecord(run)!;
  const live = new Map<string, Live>(Object.keys(record.team.members).map((name) => [name, { turn: false, handed: false, checking: false }]));
  const jobs = new Map<string, Promise<unknown>>();
  let failure: string | undefined;

  for (;;) {
    if (signal.aborted || failure !== undefined) {
      await Promise.allSettled(jobs.values());
      return signal.aborted ? { status: "stopped" } : { status: "failed", reason: failure! };
    }
    const messages = readMessages(run);
    const toDone = messages.find((message) => message.to === DONE && !jobs.has(message.from));
    if (toDone) {
      await Promise.allSettled(jobs.values());
      return { status: "done", result: deliveredText(toDone) };
    }
    for (const name of Object.keys(record.team.members)) {
      if (jobs.has(name) || !messages.some((m) => m.to === name && !m.read && !jobs.has(m.from))) continue;
      const job = work(name, record, live.get(name)!, options).then(
        () => jobs.delete(name),
        (error: unknown) => {
          jobs.delete(name);
          if (!signal.aborted) failure ??= `${name}: ${error instanceof Error ? error.message : String(error)}`;
        },
      );
      jobs.set(name, job);
    }
    if (jobs.size === 0) {
      if (messages.some((m) => m.to === PERSON && !m.read)) return { status: "waiting" };
      return { status: "failed", reason: "No member has a message to work on, and no message went to done or to the person." };
    }
    await Promise.race(jobs.values());
  }
}

/** One member's work: turns in its session until one holds an accepted handoff. */
async function work(name: string, record: RunRecord, state: Live, options: LoopOptions): Promise<void> {
  const { run, signal } = options;
  const member = record.team.members[name]!;
  const agent = record.agents[name] ?? { program: "claude" as const };
  const harness = options.harness(agent.program);
  if (member.fresh) {
    const old = readMembers(run)[name]?.sessionId;
    if (old) await harness.release(old);
    updateMember(run, name, (s) => {
      delete s.sessionId;
      s.briefed = false;
    });
  }
  if (!state.url) Object.assign(state, options.endpoint.session((args) => handoff(name, args, record, state, options)));
  state.handed = false;
  state.turn = true;
  updateMember(run, name, (s) => (s.running = true));
  try {
    while (!state.handed) {
      const saved = readMembers(run)[name] ?? {};
      const waiting = readMessages(run).filter((m) => m.to === name && !m.read);
      const { prompt, note } = turnPrompt(waiting, saved.briefed === true, record.brief);
      const step: Step = {
        prompt,
        cwd: record.folder,
        hold: true,
        protocol: { url: state.url!, token: state.token!, instructions: systemWords(name, member) },
        signal,
      };
      if (note !== undefined) step.note = note;
      if (saved.sessionId) step.resume = saved.sessionId;
      const model = member.model ?? agent.model;
      const effort = member.effort ?? agent.effort;
      if (model) step.model = model;
      if (effort) step.effort = effort;
      if (agent.instructions) step.instructions = agent.instructions;
      if (agent.tools) step.tools = agent.tools;
      const seqs = waiting.map((m) => m.seq);
      const result = await harness.run(step, {
        session: (sessionId) => updateMember(run, name, (s) => (s.sessionId = sessionId)),
        delivered: () => markRead(run, seqs),
        history: (entry) => appendTranscript(run, name, entry),
      }).catch((error: HarnessFailure) => {
        throw new Error(error.failure ? `${error.message} (${error.failure.kind})` : error.message);
      });
      markRead(run, seqs);
      updateMember(run, name, (s) => {
        s.sessionId = result.sessionId;
        s.briefed = true;
        s.turns = (s.turns ?? 0) + 1;
      });
    }
  } finally {
    state.turn = false;
    updateMember(run, name, (s) => (s.running = false));
  }
}

/** The handoff tool's rules, in order. A refusal leaves the turn going. */
async function handoff(name: string, args: HandoffArgs, record: RunRecord, state: Live, options: LoopOptions): Promise<Reply> {
  const member = record.team.members[name]!;
  if (!state.turn) return replies.noTurn();
  if (state.handed) return replies.second();
  if (state.checking) return replies.busy();
  const message = typeof args.message === "string" ? args.message.trim() : "";
  if (!message) return replies.empty();
  const to = typeof args.to === "string" && args.to.trim() ? args.to.trim() : member.next;
  if (to === undefined) return replies.noTarget(member);
  if (to !== PERSON && !Object.hasOwn(member.to, to)) return replies.outside(to, member);
  const run = member.to[to]?.run;
  let command: Message["command"];
  if (run) {
    state.checking = true;
    try {
      command = await runCommand(run, { cwd: record.folder, stdin: message, inputs: record.inputs, runId: record.id, signal: options.signal });
    } finally {
      state.checking = false;
    }
    if (command.code !== 0) {
      appendFailedCommand(options.run, name, to, command);
      return replies.commandFailed(to, command);
    }
  }
  if (!state.turn) return replies.noTurn();
  appendMessage(options.run, name, to, message, command);
  state.handed = true;
  return replies.accepted(to);
}
