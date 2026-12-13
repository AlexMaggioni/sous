// How the worker answers the tool calls of its sessions (design 5.3, 5.4 and 6.7). Each session has
// one place on the endpoint, and a call on it goes to the seat that holds the session now: the
// frame's current entry when its step has the session's key, or the overseer. A session belongs to
// its frame, so the same key in two frames is two places. start and tell go to helpers.ts (8.3).
// A helper's step works in the helper's worktree when it has one, and its question goes to the
// step that started the helper.

import { readEntry, createEntry, saveOut, writeMessage } from "./entries.js";
import { appendEvents } from "./events.js";
import { askStarter, helperName, startHelper, starterName, stopHelpers, tellHelper } from "./helpers.js";
import { agentStep, type Ctx, type Live } from "./machine.js";
import { handoffScripts } from "./script-runs.js";
import { outFolder } from "./scripts.js";
import { entryAt, entryPart, folderOf, frameKind, frameOf, helperOf, OVERSEER, planOf, runnerOf, stepAt } from "./state.js";
import { checkHandoff, HANDOFF_CHECKS, type HandoffCall } from "./tools.js";
import { answered, helperReplies, replies, type Reply } from "./words.js";

/** What a tool call sees of a seat that has no running turn. */
const NO_TURN = (): Pick<Live, "turn" | "handed" | "checking"> => ({ turn: false, handed: false, checking: false });

/** The session's place on the endpoint: made at its first turn, the same for its later turns. */
export function placeFor(ctx: Ctx, key: string): { url: string; token: string } {
  const place = key === OVERSEER ? OVERSEER : `${frameOf(key)}\n${agentStep(ctx.plan, key).session}`;
  let found = ctx.places.get(place);
  if (!found) {
    found = ctx.endpoint.session((tool, args, meta) => {
      const seat = seatAt(ctx, place);
      if (tool === "handoff") return seat === OVERSEER ? overseerHandoff(ctx, args) : handoff(ctx, seat, args, meta);
      if (tool === "ask") return Promise.resolve(ask(ctx, seat, args));
      if (tool === "start") return startHelper(ctx, seat, args);
      if (tool === "tell") return Promise.resolve(tellHelper(ctx, seat, args));
      return Promise.resolve(replies.noHelpers());
    });
    ctx.places.set(place, found);
  }
  return found;
}

/** The seat that holds the place's session now, or undefined when none does. */
function seatAt(ctx: Ctx, place: string): string | undefined {
  if (place === OVERSEER) return ctx.state.overseer ? OVERSEER : undefined;
  const frame = place.slice(0, place.indexOf("\n"));
  const current = ctx.state.frames[frame]?.current;
  const step = current && stepAt(ctx.plan, current.path);
  return step?.kind === "agent" && `${frame}\n${step.session}` === place ? current!.path : undefined;
}

/**
 * The handoff of an entry: the checks, then the exit, the message, the files of its output folder
 * moved into the run's folder (7.2), and its event. A throw while sous writes them fails the run
 * with the error as its reason, and the entry is not handed.
 */
async function handoff(ctx: Ctx, key: string | undefined, args: Record<string, unknown>, meta: Record<string, unknown>): Promise<Reply> {
  const live = (key === undefined ? undefined : ctx.live.get(key)) ?? NO_TURN();
  const entry = key === undefined ? undefined : entryAt(ctx.state, key);
  if (key === undefined || !entry) return replies.noTurn();
  const step = agentStep(ctx.plan, key);
  const folder = folderOf(ctx.record.folder, ctx.state, key);
  const out = outFolder(folder, ctx.record.id, key);
  const call: HandoffCall = { step, entry: key, folder, out, message: args.message, to: args.to, live };
  const refusal = await checkHandoff(call, [...HANDOFF_CHECKS, handoffScripts(ctx, key, ctx.live.get(key))]);
  if (refusal) {
    if (refusal.why) appendEvents(ctx.run, [{ kind: "refused", frame: frameOf(key), entry: key, why: refusal.why, text: refusal.reply.text }]);
    return refusal.reply;
  }
  const exit = call.exit!;
  const message = args.message as string;
  const codex = meta["x-codex-turn-metadata"];
  const turnId = typeof codex === "object" && codex !== null ? (codex as { turn_id?: unknown }).turn_id : undefined;
  try {
    ctx.update((state, emit) => {
      const current = entryAt(state, key)!;
      current.handed = { exit: exit.name, to: exit.to, message, ...(typeof turnId === "string" ? { turnId } : {}) };
      writeMessage(ctx.run, key, message);
      const artifacts = saveOut(ctx.run, key, out);
      emit({ kind: "handoff", frame: frameOf(key), entry: key, exit: exit.name, to: exit.to, message, artifacts });
    });
  } catch (error) {
    // The state stays as it was, and the run fails as it does when a turn's job throws.
    ctx.failure ??= `${key}: ${error instanceof Error ? error.message : String(error)}`;
    throw error;
  }
  live.handed = true;
  // A handoff stops the helpers of the entry that still work (8.3).
  stopHelpers(ctx, key);
  if (exit.to !== "done") return replies.handedOff(exit.to);
  // An exit to done in a child frame ends that frame's workflow, or the helper, and the run goes on (8.1).
  const frame = frameOf(key);
  if (frameKind(frame) === "helper") return helperReplies.handedHelper(helperName(frame), starterName(ctx.plan, frame));
  if (frameKind(frame) === "branch") return replies.handedBranch(entryPart(frame).step, entryPart(runnerOf(frame)).step);
  return frame ? replies.handedEnd(planOf(ctx.plan, frame)!.name) : replies.handedLast();
}

/** A question of an entry, or of the overseer, which gets nobody. An entry in a helper asks the helper's starter (5.4). */
function ask(ctx: Ctx, key: string | undefined, args: Record<string, unknown>): Reply {
  const live = key === undefined ? undefined : ctx.live.get(key);
  if (key === undefined || !live?.turn) return replies.noTurnToAsk();
  const entry = key === OVERSEER ? undefined : entryAt(ctx.state, key);
  if (key !== OVERSEER && (live.handed || entry?.handed)) return replies.askAfterHandoff();
  if (key !== OVERSEER && entry?.asked) return replies.askedAlready();
  const question = typeof args.question === "string" ? args.question.trim() : "";
  if (!question) return replies.emptyQuestion();
  const helper = key === OVERSEER ? undefined : helperOf(key);
  if (helper) return askStarter(ctx, key, helper, question);
  if (key === OVERSEER || ctx.record.handsOff) {
    appendEvents(ctx.run, [{ kind: "question", frame: key === OVERSEER ? "" : frameOf(key), entry: key, text: question, to: "nobody" }]);
    return replies.nobody();
  }
  const to = ctx.record.overseer ? "overseer" : "person";
  ctx.update((state, emit) => {
    const current = entryAt(state, key)!;
    const event = emit({ kind: "question", frame: frameOf(key), entry: key, text: question, to });
    current.asked = { seq: event.seq, text: question, to };
    if (to === "person") return;
    state.overseer ??= { session: {}, inbox: [], turn: 0 };
    state.overseer.asking = { entry: key, step: current.step, seq: event.seq, text: question };
    // The overseer's session has its note once: a later question sends the prompt alone.
    state.overseer.unsent = state.overseer.session.id ? "prompt" : "all";
    if (!readEntry(ctx.run, OVERSEER)) createEntry(ctx.run, OVERSEER, { kind: "agent", startedAt: new Date().toISOString(), turns: 0 });
  });
  return to === "person" ? replies.askedPerson() : replies.askedOverseer();
}

/** The overseer's handoff: its message is the answer to the question it has. */
async function overseerHandoff(ctx: Ctx, args: Record<string, unknown>): Promise<Reply> {
  const live = ctx.live.get(OVERSEER);
  const asking = ctx.state.overseer?.asking;
  if (!live?.turn || !asking) return replies.noTurn();
  if (live.handed) return replies.handedAlready();
  const message = typeof args.message === "string" ? args.message : "";
  if (!message.trim()) return replies.emptyMessage();
  live.handed = true;
  ctx.update((state, emit) => {
    delete state.overseer!.asking;
    const event = emit({ kind: "answer", frame: frameOf(asking.entry), entry: asking.entry, text: message, by: "overseer" });
    const current = entryAt(state, asking.entry);
    if (!current?.asked) return;
    delete current.asked;
    current.inbox.push({ seq: event.seq, kind: "answer", text: answered("overseer", message) });
  });
  return replies.answeredStep(asking.step);
}
