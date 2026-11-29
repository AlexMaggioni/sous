// The checks of a step's session and until fields, which session handles and agent() send to the
// engine. workflow.ts runs them on each call before it hashes it. Nothing here does I/O.

import { isAbsolute } from "node:path";
import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import type { Can } from "../protocol/grants.js";
import { isTurnMark, type TurnMark } from "../room/turn-mark.js";
import type { RoomTag } from "../run-events.js";
import { checkUntil } from "./until.js";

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
  /** What a room turn or a send into a room hashes in place of its prompt (turns/session.ts). */
  hashed?: string;
  /** The `can` of the session() or agent() the step runs on, as readCan read it. The steps module
   *  resolves it into the session's grant. It stays out of the call hash, so a resume with another
   *  `can` replays the old turns. */
  can?: Can;
}

const KEYS = "key, start, once, place, worktree, waits, room, note, mark, hashed and can";

/** Checks a step's session and until fields. Fails with what the first wrong field takes. */
export function checkSessionFields(options: { until?: unknown; session?: unknown }): void {
  const refuse = (message: string): never => {
    throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
  };
  checkUntil(options.until);
  const session = options.session;
  if (session === undefined) return;
  if (session === null || typeof session !== "object" || Array.isArray(session)) refuse("session takes an object");
  const { key, start, once, place, worktree, waits, room, note, mark, hashed, can, ...rest } = session as Record<string, unknown>;
  if (Object.keys(rest).length > 0) refuse(`session takes ${KEYS}, not ${Object.keys(rest).join(", ")}`);
  if (hashed !== undefined && typeof hashed !== "string") refuse("session.hashed is a text");
  if (can !== undefined && (typeof can !== "object" || can === null || Array.isArray(can))) refuse("session.can is the can of session() or agent()");
  if (mark !== undefined && !isTurnMark(mark)) refuse("session.mark is a room turn's ended and replayed calls");
  if (note !== undefined && typeof note !== "string") refuse("session.note is a text");
  if (room !== undefined && (typeof room !== "object" || room === null || typeof (room as RoomTag).name !== "string" || !Number.isSafeInteger((room as RoomTag).call))) refuse("session.room is a room's name and call");
  if (waits !== undefined && typeof waits !== "function") refuse("session.waits is a function");
  if (once !== undefined && typeof once !== "boolean") refuse("session.once is true or false");
  if (start !== "fresh" && start !== "kept" && start !== "fork") refuse('session.start is "fresh", "kept" or "fork"');
  if (key !== undefined && (typeof key !== "string" || key.trim() === "")) refuse("session.key is a label");
  if (start !== "fresh" && key === undefined) refuse(`a ${start === "fork" ? "forked" : "kept"} session needs a key`);
  if (place !== undefined && place !== "worktree") refuse('session.place is "worktree"');
  if (worktree !== undefined && (typeof worktree !== "string" || !isAbsolute(worktree))) refuse("session.worktree is a folder's full path");
  if (worktree !== undefined && place === undefined) refuse("session.worktree needs place");
}
