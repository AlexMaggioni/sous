// The checks of a step's session and until fields, which session handles and agent() send to the
// engine. workflow.ts runs them on each call before it hashes it. Nothing here does I/O.

import { isAbsolute } from "node:path";
import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { Can } from "../protocol/grants.js";
import { isTurnMark, type TurnMark } from "../room/turn-mark.js";
import type { InSend, RoomTag } from "../run-events.js";
import { checkUntil } from "./until.js";

/** What session.ts knows of a turn's place in its send. The run adds the send's first call. */
export type SendTurn = Omit<InSend, "first">;

/** A step's session. A step without a key runs one turn on a session no later step uses. */
export interface StepSession {
  key?: string;
  start: "fresh" | "kept" | "fork";
  /** True for the key of a one-turn step with no schema. Its turns go on in its session only after
   *  the person stepped in or the agent asked, so the program is not kept open between them. */
  once?: boolean;
  /** The place the step asked for. Its inputs record it, whether or not sous could make it. */
  place?: "worktree";
  /** The folder of the worktree the step works in, which turns/session.ts made. */
  worktree?: string;
  /** Called when the turn waits because the person holds its session. A room goes on without the member then. */
  waits?: () => void;
  /** The room this turn belongs to. The step records it, and it stays out of the call hash. */
  room?: RoomTag;
  /** The step's own note, such as a room's text, sent apart from the prompt. The row records it, and it stays out of the call hash. */
  note?: string;
  /** A room turn's hooks for where its answer joins the transcript, which its row records as `waited`. */
  mark?: TurnMark;
  /** The room a room turn or a send into a room is in: its name, its members' labels, its decider,
   *  and `talk` for a turn of the room's talk. The steps module puts it in the turn's grant and
   *  checks the turn's reports against it. It stays out of the call hash. */
  inRoom?: { name: string; members: string[]; decider?: string; talk?: true };
  /** What a room turn or a send into a room hashes in place of its prompt (turns/session.ts). */
  hashed?: string;
  /** The `can` of the session() or agent() the step runs on, as readCan read it. The steps module
   *  resolves it into the session's grant. It stays out of the call hash, so a resume with another
   *  `can` replays the old turns. */
  can?: Can;
  /** Which send of the session the turn belongs to, and its turn within that send. Its start
   *  records it with the send's first call, so the page draws a send's turns as one node. It stays
   *  out of the call hash. */
  inSend?: SendTurn;
}

const KEYS = "key, start, once, place, worktree, waits, room, inRoom, note, mark, hashed, can and inSend";

/** What a turn's start records of its session: the room it is a turn of, and where it sits in its
 *  send. `first` is the call index of the send's first turn that started in this run's level, which
 *  `run` stands for: its own index for a first turn, and that turn's index for each later one. A
 *  later turn whose first turn never started here, which no resume gives, is taken as the first. */
export function startTags(session: StepSession | undefined, callIndex: number, run: object): { room?: RoomTag; inSend?: InSend } {
  const room = session?.room === undefined ? {} : { room: session.room };
  const at = session?.inSend;
  if (at === undefined) return room;
  const firsts = firstCalls.get(run) ?? new Map<string, number>();
  firstCalls.set(run, firsts);
  const send = `${session?.key ?? ""}\n${at.send}`;
  const first = at.turn === 1 ? undefined : firsts.get(send);
  if (first === undefined) firsts.set(send, callIndex);
  return { ...room, inSend: { ...at, first: first ?? callIndex } };
}

/** The call index of each send's first turn, by run level and by the session's key and send. */
const firstCalls = new WeakMap<object, Map<string, number>>();

/** Checks a step's session and until fields. Fails with what the first wrong field takes. */
export function checkSessionFields(options: { until?: unknown; session?: unknown }): void {
  const refuse = (message: string): never => {
    throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
  };
  checkUntil(options.until);
  const session = options.session;
  if (session === undefined) return;
  if (session === null || typeof session !== "object" || Array.isArray(session)) refuse("session takes an object");
  const { key, start, once, place, worktree, waits, room, inRoom, note, mark, hashed, can, inSend, ...rest } = session as Record<string, unknown>;
  if (Object.keys(rest).length > 0) refuse(`session takes ${KEYS}, not ${Object.keys(rest).join(", ")}`);
  if (hashed !== undefined && typeof hashed !== "string") refuse("session.hashed is a text");
  if (inSend !== undefined && !isInSend(inSend)) refuse("session.inSend is a send's number and a turn's number within it, each from 1");
  if (can !== undefined && (typeof can !== "object" || can === null || Array.isArray(can))) refuse("session.can is the can of session() or agent()");
  if (mark !== undefined && !isTurnMark(mark)) refuse("session.mark is a room turn's ended and replayed calls");
  if (note !== undefined && typeof note !== "string") refuse("session.note is a text");
  if (room !== undefined && (typeof room !== "object" || room === null || typeof (room as RoomTag).name !== "string" || !Number.isSafeInteger((room as RoomTag).call))) refuse("session.room is a room's name and call");
  if (inRoom !== undefined && !isInRoom(inRoom)) refuse("session.inRoom is a room's name, members and decider");
  if (waits !== undefined && typeof waits !== "function") refuse("session.waits is a function");
  if (once !== undefined && typeof once !== "boolean") refuse("session.once is true or false");
  if (start !== "fresh" && start !== "kept" && start !== "fork") refuse('session.start is "fresh", "kept" or "fork"');
  if (key !== undefined && (typeof key !== "string" || key.trim() === "")) refuse("session.key is a label");
  if (start !== "fresh" && key === undefined) refuse(`a ${start === "fork" ? "forked" : "kept"} session needs a key`);
  if (place !== undefined && place !== "worktree") refuse('session.place is "worktree"');
  if (worktree !== undefined && (typeof worktree !== "string" || !isAbsolute(worktree))) refuse("session.worktree is a folder's full path");
  if (worktree !== undefined && place === undefined) refuse("session.worktree needs place");
}

/** Whether a session's `inSend` field is a send's number and a turn's number, each a whole number from 1. */
function isInSend(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { send, turn } = value as Record<string, unknown>;
  return [send, turn].every((n) => Number.isSafeInteger(n) && (n as number) >= 1);
}

/** Whether a session's `inRoom` field is a room's name, its members' labels, its decider and whether the turn is of its talk. */
function isInRoom(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const { name, members, decider, talk } = value as Record<string, unknown>;
  return typeof name === "string" && Array.isArray(members) && members.every((label) => typeof label === "string") && (decider === undefined || typeof decider === "string") && (talk === undefined || talk === true);
}
