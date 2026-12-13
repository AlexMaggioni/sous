// One turn of a seat's session (design 5.2, 6.3 and 6.10): the message it sends, the step the
// harness runs, and what the state and the entry's files keep of it. A turn is one job of the
// worker's loop, and the loop decides after each turn what comes next.
//
// The message of a turn, first match wins: the note and the prompt the program does not have
// yet, the oldest message in the seat's inbox, with its note when it has one, such as a helper's
// result (8.3), "Continue the task." after a cut turn, and
// "Continue, or call handoff when this step's work is done." after any other. Each kept message
// is a turn of its own, so a kept /compact still runs as a command (6.8). The state forgets a
// message only once the program has it, so a worker killed at any moment sends it again or not
// at all.
//
// A helper's step works in the helper's worktree when it has one, and a starter whose helpers
// still work is not counted as bare: it waits for their messages.
//
// Every session runs with no permission prompt and no classifier (decision 127): a step's, a
// helper's and the overseer's, since each turn of each comes here. On Claude Code, sous's own
// hook still checks each call against the step's tool lists and the sous tools its message grants.
//
// A usage limit makes the turn wait for the reset, with the run's record saying so, and the next
// turn goes on in the same session with "Continue the task.", as the old loop did.
//
// After three turns of an entry in a row that end with no accepted handoff and no question, the
// third "Continue" is not sent: sous asks the person about the entry (decision 107). Only sous's own
// prompts keep the count going. A turn whose prompt holds the task, a message or an answer, or that
// reads a steered tell, is the first of a new count, and a join of the session starts the count
// over (worker.ts, or control.ts while no worker runs). The overseer counts its turns with no
// answer the same way, and after the third, sous gives the question to the person on behalf of the
// entry that asked. A turn that did not end well, such as a cut one, adds nothing, but one that
// would be the first of a new count starts the count over.
//
// The entry's entry.json adds up each turn's tokens and its own cost, the session's reported cost
// less the last one the state keeps for the session. The overseer's input.md gets its note and
// each question once the program has it. The transcript's line of the turn's message holds the
// note and the prompt, as the agent got them, though the harness writes the prompt alone.

import { join } from "node:path";
import { filesToRead } from "./artifacts.js";
import { addUsage, appendInput, appendTranscript, updateEntry, writeInput, type HistoryLine, type Usage } from "./entries.js";
import { fillServers, namedSecrets, runEnv } from "./env.js";
import type { Emit } from "./events.js";
import { personEnv } from "./home.js";
import { helpersPart, helperName, openHelpers, starterName } from "./helpers.js";
import { agentStep, seatOf, sessionOf, settingsOf, type Ctx, type Live } from "./machine.js";
import type { SessionSettings } from "./plan.js";
import { outFolder, scriptName } from "./scripts.js";
import { entryAt, entryPart, folderOf, frameKind, frameOf, OVERSEER, planOf, runnerOf, type RunState, type Seat, type SessionState } from "./state.js";
import { updateRecord } from "./store.js";
import { placeFor } from "./answers.js";
import { bareTurns, CONTINUE, CONTINUE_TASK, entryNote, overseerNote, overseerPrompt, systemLines, type AttachedFile, type NoteParts } from "./words.js";

/** The wait after a usage limit's reset, so the program counts it as passed. */
const LIMIT_MARGIN_MS = 5_000;
/** The wait when the reset has passed already. */
const LIMIT_PASSED_MS = 60_000;
/** The wait when the program gives no reset time. */
const LIMIT_UNKNOWN_MS = 30 * 60_000;
/** The turns in a row with no accepted handoff and no question after which an entry asks the person (decision 107). */
const BARE_TURNS = 3;
/** The mode of each program's sessions: no permission prompt, classifier, reviewer or sandbox (decision 127). */
const MODES: Record<SessionSettings["harness"], string> = { claude: "bypassPermissions", codex: "agent-full-access" };

/** When a turn that hit a usage limit tries again. */
function limitEnd(resetAt: string | undefined, now = Date.now()): number {
  const reset = resetAt === undefined ? Number.NaN : Date.parse(resetAt);
  if (Number.isNaN(reset)) return now + LIMIT_UNKNOWN_MS;
  return reset > now ? reset + LIMIT_MARGIN_MS : now + LIMIT_PASSED_MS;
}

/** Waits `ms`, or until the signal aborts. */
export function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done);
  });
}

/** A turn's message, and what the state forgets once the program has it. */
interface Shaped {
  note?: string;
  prompt: string;
  /** The seat's unsent before the turn, and after the program has the message. */
  unsent?: Seat["unsent"];
  next?: Seat["unsent"];
  /** The inbox items the message carries. */
  carried: number[];
  /** True when the note gives the session the run's context. */
  context: boolean;
}

/** What the note names in place of the run's workflow: the helper, the branch written as one step, or the nested workflow whose frame it is. */
function framePart(ctx: Ctx, frame: string, workflow: string): Pick<NoteParts, "helper" | "branch" | "ends"> {
  const kind = frameKind(frame);
  if (kind === "helper") return { helper: { name: helperName(frame), starter: starterName(ctx.plan, frame) } };
  if (kind === "branch") return { branch: { name: entryPart(frame).step, parallel: entryPart(runnerOf(frame)).step } };
  return frame ? { ends: workflow } : {};
}

/** The files attached to the run's start, each with its path, for a note. */
const attachedOf = (ctx: Ctx): AttachedFile[] => (ctx.record.attached ?? []).map((file) => ({ ...file, path: join(ctx.run.attached, file.name) }));

/**
 * The first message of a seat: its note and its prompt. An entry's note names the workflow of its
 * frame, gives that workflow's context and the files attached to the run, and counts the step's
 * entries and cap in that frame. A session gets the context and the files once. A step of a child
 * frame ends that frame's workflow by an exit to done, not the run.
 */
function firstMessage(ctx: Ctx, state: RunState, key: string): { note: string; prompt: string; context: boolean } {
  const frame = key === OVERSEER ? "" : frameOf(key);
  const plan = planOf(ctx.plan, frame)!;
  const fresh = !sessionOf(ctx, state, key).context;
  const context = fresh ? plan.context : undefined;
  const attached = fresh ? attachedOf(ctx) : [];
  const told = context !== undefined || attached.length > 0;
  if (key === OVERSEER) {
    const asking = state.overseer!.asking!;
    return { note: overseerNote(ctx.plan.name, context, attached), prompt: overseerPrompt(asking.step, asking.entry, asking.text), context: told };
  }
  const entry = entryAt(state, key)!;
  const step = agentStep(ctx.plan, key);
  const cap = step.maxEntries === undefined ? undefined : step.maxEntries + (state.frames[frame]!.extra[step.id] ?? 0);
  const read = filesToRead(ctx.run, ctx.plan, key);
  const helpers = helpersPart(ctx.plan, key);
  const note = entryNote({
    ...(context === undefined ? {} : { context }),
    ...(attached.length ? { attached } : {}),
    workflow: plan.name,
    ...framePart(ctx, frame, plan.name),
    step: step.id,
    n: entry.n,
    ...(cap === undefined ? {} : { cap }),
    ...(entry.received ? { received: entry.received } : {}),
    ...(read.length ? { read } : {}),
    ...(step.outputs.length ? { save: { folder: outFolder(folderOf(ctx.record.folder, state, key), ctx.record.id, key), outputs: step.outputs } } : {}),
    exits: step.exits,
    ...(helpers ? { helpers } : {}),
    ...(step.handoff.length ? { handoff: step.handoff.map(scriptName) } : {}),
  });
  return { note, prompt: step.prompt, context: told };
}

/** The message of the seat's next turn. */
function shape(ctx: Ctx, key: string, takesNote: (prompt: string) => boolean): Shaped {
  const state = ctx.state;
  const seat = seatOf(state, key)!;
  if (seat.unsent === "all") {
    const first = firstMessage(ctx, state, key);
    if (!takesNote(first.prompt)) return { prompt: first.note, unsent: "all", next: "prompt", carried: [], context: first.context };
    return { note: first.note, prompt: first.prompt, unsent: "all", carried: [], context: first.context };
  }
  if (seat.unsent === "prompt") return { prompt: firstMessage(ctx, state, key).prompt, unsent: "prompt", carried: [], context: false };
  const oldest = seat.inbox[0];
  if (oldest?.note !== undefined) {
    const carried = { carried: [oldest.seq], context: false };
    return takesNote(oldest.text) ? { note: oldest.note, prompt: oldest.text, ...carried } : { prompt: `${oldest.note}\n\n${oldest.text}`, ...carried };
  }
  if (oldest) return { prompt: oldest.text, carried: [oldest.seq], context: false };
  return { prompt: seat.goOn ? CONTINUE_TASK : CONTINUE, carried: [], context: false };
}

/** True when the error is a failure the harness threw, with its kind. */
function failureOf(error: unknown): { kind: string; resetAt?: string; usage?: Usage; message: string } | undefined {
  if (typeof error !== "object" || error === null || !("failure" in error)) return undefined;
  const { failure, usage, message } = error as { failure: { kind: string; resetAt?: string }; usage?: Usage; message: string };
  return { kind: failure.kind, ...(failure.resetAt ? { resetAt: failure.resetAt } : {}), ...(usage ? { usage } : {}), message };
}

/** Runs one turn of the seat `key`. It throws when the program fails, and the run fails with it. */
export async function runTurn(ctx: Ctx, key: string): Promise<void> {
  const settings = settingsOf(ctx, key);
  const harness = ctx.harness(settings.harness);
  const shaped = shape(ctx, key, (prompt) => harness.takesNote?.(prompt) ?? true);
  // The turn reads the env file and the named secrets before it marks itself running, so a file or
  // a secret that is gone fails the run with no turn left running. The named secrets come after the
  // env file's, so a ${NAME} of an MCP server reads the secret, and sous's own variables come last
  // (triggers design 8.4).
  const env = { ...runEnv(ctx.record), ...namedSecrets(ctx.home.secrets, settings.secrets ?? []), SOUS_RUN_ID: ctx.record.id, SOUS_ENTRY: key };
  const { turn, resume } = ctx.update((state) => {
    const seat = seatOf(state, key)!;
    seat.running = true;
    seat.turn += 1;
    delete seat.goOn;
    return { turn: seat.turn, resume: sessionOf(ctx, state, key).id };
  });
  if (shaped.unsent === "all" && key !== OVERSEER) writeInput(ctx.run, key, shaped.note === undefined ? shaped.prompt : `${shaped.note}\n\n${shaped.prompt}`);
  const live: Live = { turn: true, handed: !!seatOf(ctx.state, key)!.handed, checking: false, cuttable: false, cut: new AbortController(), tried: new Set(), kept: seatOf(ctx.state, key)!.inbox.map((item) => item.seq) };
  ctx.live.set(key, live);

  // The program has the message: the state forgets what it carried. It runs again on success, and does nothing the second time.
  const took = (sessionId: string) =>
    ctx.update((state) => {
      const seat = seatOf(state, key);
      if (!seat) return;
      if (shaped.unsent !== undefined && seat.unsent === shaped.unsent) {
        if (key === OVERSEER) overseerInput(ctx, shaped);
        if (shaped.next) seat.unsent = shaped.next;
        else delete seat.unsent;
      }
      seat.inbox = seat.inbox.filter((item) => !shaped.carried.includes(item.seq));
      const session = sessionOf(ctx, state, key);
      session.id = sessionId;
      if (shaped.context) session.context = true;
    });

  // The harness writes the turn's message as its first line, the prompt without the note.
  let noted = shaped.note === undefined;
  const whole = (line: HistoryLine): HistoryLine => {
    if (noted || line.role !== "user" || line.kind !== "text" || line.text !== shaped.prompt) return line;
    noted = true;
    return { ...line, text: `${shaped.note}\n\n${shaped.prompt}` };
  };

  const folder = key === OVERSEER ? ctx.record.folder : folderOf(ctx.record.folder, ctx.state, key);
  const place = placeFor(ctx, key);
  let sessionId: string | undefined;
  let model: string | undefined;
  let usage: Usage | undefined;
  let ok = false;
  try {
    const result = await harness.run(
      {
        prompt: shaped.prompt,
        ...(shaped.note === undefined ? {} : { note: shaped.note }),
        cwd: folder,
        mode: MODES[settings.harness],
        ...(settings.model ? { model: settings.model } : {}),
        ...(settings.effort ? { effort: settings.effort } : {}),
        ...(settings.instructions ? { instructions: settings.instructions } : {}),
        ...(settings.tools ? { tools: settings.tools } : {}),
        ...(settings.skills ? { skills: settings.skills } : {}),
        ...(settings.mcpServers ? { mcpServers: fillServers(settings.mcpServers, { ...personEnv(), ...env }) } : {}),
        ...(resume ? { resume } : {}),
        hold: true,
        protocol: {
          url: place.url,
          token: place.token,
          instructions: systemLines(folder, { handsOff: !!ctx.record.handsOff || key === OVERSEER }),
          reportedDone: (turnId) => seatOf(ctx.state, key)?.handed?.turnId === turnId,
        },
        env,
        signal: AbortSignal.any([ctx.signal, live.cut.signal]),
      },
      {
        session: (id) => (sessionId = id),
        model: (name) => (model = name),
        history: (line) => appendTranscript(ctx.run, key, turn, whole(line)),
        steer: (send) => {
          if (send) live.send = send;
          else delete live.send;
        },
        delivered: () => {
          if (sessionId) took(sessionId);
          live.cuttable = true;
        },
      },
    );
    sessionId = result.sessionId;
    model = result.model;
    usage = result.usage;
    took(result.sessionId);
    ok = true;
  } catch (error) {
    const failure = failureOf(error);
    if (!failure) throw error;
    usage = failure.usage;
    // A cut turn goes on later, and a handoff that went through is the step's work, whatever the program does after it.
    if (ctx.signal.aborted || live.cut.signal.aborted || seatOf(ctx.state, key)?.handed) return;
    if (failure.kind !== "usage_limit") throw new Error(`${failure.message} (${failure.kind})`);
    await waitForLimit(ctx, key, live, failure.resetAt);
  } finally {
    live.turn = false;
    delete live.send;
    ctx.live.delete(key);
    // The worker writes the entry's sum and the session's last cost under the run's lock,
    // entry.json first and state.json after it, so a new worker counts the next turn from that
    // cost. A kill between the two writes counts that turn's cost twice.
    ctx.update((state, emit) => {
      const seat = seatOf(state, key);
      if (seat) {
        delete seat.running;
        const wanted = key === OVERSEER ? !!state.overseer?.asking : !seat.handed;
        if (!ok && wanted) seat.goOn = true;
        const first = shaped.unsent !== undefined || shaped.carried.length > 0 || !!live.steered;
        if (ok) countBare(state, key, first, emit);
        else if (first) delete seat.bare;
      }
      const own = seat ? ownUsage(sessionOf(ctx, state, key), usage) : usage;
      updateEntry(ctx.run, key, (file) => {
        if (ok) file.turns += 1;
        addUsage(file, own);
        if (sessionId) file.session = sessionId;
        if (model) file.model = model;
      });
    });
  }
}

/**
 * Counts a seat's turn that ended well (decision 107). One that handed off or asked, or for the
 * overseer one after which it has no question, starts the count over. Any other adds one, or is the
 * first of a new count when `first`. At the third, sous asks the person about the entry in place of
 * the next "Continue", and the overseer's question goes to the person. While a message waits in the
 * inbox, the next turn sends it and no "Continue", so sous does not ask.
 */
function countBare(state: RunState, key: string, first: boolean, emit: Emit): void {
  const seat = seatOf(state, key)!;
  if (key === OVERSEER ? !state.overseer!.asking : seat.handed || seat.asked) {
    delete seat.bare;
    return;
  }
  // A starter whose helpers still work waits for their messages, with no "Continue" (8.3).
  if (key !== OVERSEER && openHelpers(state, key).length) {
    delete seat.bare;
    return;
  }
  seat.bare = first ? 1 : (seat.bare ?? 0) + 1;
  if (seat.bare < BARE_TURNS || seat.inbox.length) return;
  delete seat.bare;
  if (key === OVERSEER) return toPerson(state, emit);
  const text = bareTurns(key);
  const event = emit({ kind: "question", frame: frameOf(key), entry: key, text, to: "person", from: "sous" });
  seat.asked = { seq: event.seq, text, to: "person", from: "sous" };
}

/** Gives the overseer's question to the person, on behalf of the entry that asked, as in a run with no overseer (decision 107). */
function toPerson(state: RunState, emit: Emit): void {
  const asking = state.overseer!.asking!;
  delete state.overseer!.asking;
  const entry = entryAt(state, asking.entry);
  if (entry?.asked?.to !== "overseer") return;
  const event = emit({ kind: "question", frame: frameOf(asking.entry), entry: asking.entry, text: asking.text, to: "person" });
  entry.asked = { seq: event.seq, text: asking.text, to: "person" };
}

/**
 * The turn's usage with its own cost. Claude Code reports the session's cost so far, across
 * resumes, so the turn's cost is that figure less the last one the session reported, which the
 * state keeps. A lower figure above 0 counts in full, since the program counted from zero again.
 * A figure of 0 counts nothing and leaves the last one as it is, since a turn stopped by a usage
 * limit reports 0. So does a turn with no cost (6.10 and decision 59).
 */
function ownUsage(session: SessionState, usage: Usage | undefined): Usage | undefined {
  if (usage?.costUsd === undefined || usage.costUsd === 0) return usage;
  const last = session.cost ?? 0;
  session.cost = usage.costUsd;
  return { ...usage, costUsd: usage.costUsd >= last ? usage.costUsd - last : usage.costUsd };
}

/** Writes the overseer's input.md: its note and first question, then each later question as sous sent it. */
function overseerInput(ctx: Ctx, shaped: Shaped): void {
  if (shaped.unsent === "all") writeInput(ctx.run, OVERSEER, shaped.note === undefined ? shaped.prompt : `${shaped.note}\n\n${shaped.prompt}`);
  else appendInput(ctx.run, OVERSEER, shaped.prompt);
}

/** Waits for a usage limit's reset, with the run's record saying which entry waits and until when. */
async function waitForLimit(ctx: Ctx, key: string, live: Live, resetAt: string | undefined): Promise<void> {
  const until = limitEnd(resetAt);
  updateRecord(ctx.run, (record) => {
    record.limit = { entry: key, until: new Date(until).toISOString() };
  });
  live.cuttable = true;
  await pause(until - Date.now(), AbortSignal.any([ctx.signal, live.cut.signal]));
  updateRecord(ctx.run, (record) => {
    delete record.limit;
  });
}
