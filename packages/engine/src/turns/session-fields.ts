// The checks of a step's session and until fields, which session handles and agent() send to the
// engine. workflow.ts runs them on each call before it hashes it. Nothing here does I/O.

import { isAbsolute } from "node:path";
import { WorkflowError, WorkflowErrorCode } from "../errors.js";
import { isTurnMark } from "../room/turn-mark.js";
import type { RoomTag } from "../run-events.js";
import { checkUntil } from "./until.js";

const KEYS = "key, start, once, place, worktree, waits, room, note, mark and hashed";

/** Checks a step's session and until fields. Fails with what the first wrong field takes. */
export function checkSessionFields(options: { until?: unknown; session?: unknown }): void {
  const refuse = (message: string): never => {
    throw new WorkflowError(message, WorkflowErrorCode.SCRIPT_VALIDATION_ERROR, { recoverable: false });
  };
  checkUntil(options.until);
  const session = options.session;
  if (session === undefined) return;
  if (session === null || typeof session !== "object" || Array.isArray(session)) refuse("session takes an object");
  const { key, start, once, place, worktree, waits, room, note, mark, hashed, ...rest } = session as Record<string, unknown>;
  if (Object.keys(rest).length > 0) refuse(`session takes ${KEYS}, not ${Object.keys(rest).join(", ")}`);
  if (hashed !== undefined && typeof hashed !== "string") refuse("session.hashed is a text");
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
