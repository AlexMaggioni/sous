// The note sous steers into a running turn when a message reaches its session's queue (DESIGN
// "Children"). A turn whose last accepted report is `working` and that still runs, such as a parent
// that waits inside its turn for its children, hears once per turn that a message waits
// (WORDS.messageWaits). The message itself stays in the queue, and the session's next turn
// delivers it, once, with its row. A message that came earlier in the turn, before the working
// report, counts too: the turn did not read it, since its note block was made at its start.
//
// The note is not a message: the queue never holds it, no row delivers it, and no hash counts it.
// It goes through the steering board, as a person's `sous tell` to a running turn does, so on
// Claude Code it arrives after the current tool call, and on Codex it ends a clock.sleep early.

import { randomUUID } from "node:crypto";
import type { SessionRef } from "../protocol/calls.js";
import type { QueueStore } from "../protocol/queue.js";
import { WORDS } from "../protocol/words.js";
import type { LiveCall, SteeringBoard } from "./steering.js";

/** One turn of a session, as the notes follow it. */
export interface NotedTurn {
  /** The turn took an accepted report with this status. A working one may steer the note. */
  reported(status: string): void;
  /** The turn ended. It hears nothing more. */
  end(): void;
}

export interface WaitingNotes {
  /**
   * A turn of the session `ref` runs now, as `call` on the steering board. A turn with no call on
   * the board, since its call has no run or index, follows the same rules and is never steered.
   */
  begin(ref: SessionRef, call: LiveCall | undefined): NotedTurn;
  /** A message reached the queue of `to`. */
  queued(to: SessionRef): void;
}

/**
 * The notes of the turns that run now, sent through `board`. Without a board nothing is steered.
 * A turn is steered at most once, and only while it runs: when it has an accepted report whose
 * status is `working` as its last, and a message reached its session's queue since it began.
 */
export function createWaitingNotes(board: Pick<SteeringBoard, "tell"> | undefined): WaitingNotes {
  const turns = new Map<string, Turn>();
  const keyOf = (ref: SessionRef) => `${ref.scope}\n${ref.key}`;
  const tell = (turn: Turn) => {
    if (turn.told || !turn.working || !turn.waits || !turn.call || !board) return;
    turn.told = true;
    const { label, scope, callIndex } = turn.call;
    void board.tell({ label: label ?? "", scope, callIndex }, WORDS.messageWaits, randomUUID());
  };
  return {
    begin(ref, call) {
      const key = keyOf(ref);
      const turn: Turn = { ...(call ? { call } : {}), working: false, waits: false, told: false };
      turns.set(key, turn);
      return {
        reported(status) {
          turn.working = status === "working";
          tell(turn);
        },
        end() {
          turn.told = true;
          if (turns.get(key) === turn) turns.delete(key);
        },
      };
    },
    queued(to) {
      const turn = turns.get(keyOf(to));
      if (!turn) return;
      turn.waits = true;
      tell(turn);
    },
  };
}

/** One running turn as the notes follow it. */
interface Turn {
  call?: LiveCall;
  /** Its last accepted report is working. */
  working: boolean;
  /** A message reached its session's queue since it began. */
  waits: boolean;
  /** It heard the note, or ended. */
  told: boolean;
}

/**
 * The run's queue, which tells `heard` the recipient of each message it stores that no turn has
 * delivered yet. A message stored again under its id, such as a replayed say whose message was
 * delivered already, is not heard again.
 */
export function withHeard(queue: QueueStore, heard: (to: SessionRef) => void): QueueStore {
  return {
    append(message) {
      const stored = queue.append(message);
      for (const one of stored) if (queue.undelivered(one.to).some((waiting) => waiting.id === one.id)) heard(one.to);
      return stored;
    },
    undelivered: (to) => queue.undelivered(to),
    delivered: (ids) => queue.delivered(ids),
  };
}
