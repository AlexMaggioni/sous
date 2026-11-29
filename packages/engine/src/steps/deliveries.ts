// The queue's side of a turn. At the turn's start the messages that wait for its session go in its
// note block, and its journal row lists them through the call's onRecord. A message counts as
// delivered only when the note that carried it reached the program and the row that records it is
// kept (DESIGN, "The queue"). So a turn whose program drops the note, such as Codex's /compact,
// takes none. A turn that throws gives them back. A turn that ends holds them until the engine
// settles its call: a kept or replayed row marks the messages it lists delivered, and a call that
// keeps no row, such as an attempt the engine refuses after it returned, frees them for its retry
// or the session's next turn. A turn that does not reach its program, such as one that a person's
// report ended, takes none.

import { noteOfDeliveries, toDeliveries, type Delivery, type QueueStore } from "../protocol/queue.js";
import type { StepRequest } from "./agent-run.js";
import { refOf } from "./step-session.js";

/** The messages one turn took: the note block's part for them, and its two ends. */
export interface TakenMessages {
  note?: string;
  /** The turn threw. The messages wait again. */
  giveBack(): void;
  /** The turn ended. Unless given back, the messages wait for the engine to settle the call. */
  end(): void;
}

export interface Deliveries {
  /** The turn's messages, or none when `takesNote` is false: its program drops the note. */
  take(call: StepRequest, takesNote: boolean): TakenMessages | undefined;
  /** AgentRunner.settled: the call's row, when it kept or replayed one, marks its deliveries delivered. */
  settled(scope: string, index: number, row?: { deliveries?: readonly Delivery[] }): void;
}

/** Takes each turn's messages from the run's queue. Without one a turn takes none. */
export function createDeliveries(queue: QueueStore | undefined): Deliveries {
  // The messages each call took, by its run and index, which no other call takes meanwhile.
  const held = new Map<string, readonly string[]>();
  const keyOf = (scope: string | undefined, index: number) => `${scope ?? "run"}#${index}`;
  let unnumbered = 0;
  return {
    take(call, takesNote) {
      // A new attempt of a call: the earlier attempt keeps no row.
      const key = call.callIndex === undefined ? undefined : keyOf(call.runId, call.callIndex);
      if (key !== undefined) held.delete(key);
      if (!queue || !takesNote) return undefined;
      const others = new Set([...held.values()].flat());
      const messages = queue.undelivered(refOf(call)).filter((message) => !others.has(message.id));
      if (messages.length === 0) return undefined;
      const ids = messages.map((message) => message.id);
      // A call the engine did not number has no row to wait for, and its messages count at its end.
      const mine = key ?? `?${++unnumbered}`;
      held.set(mine, ids);
      const deliveries = toDeliveries(messages);
      call.onRecord?.({ deliveries });
      const ours = () => held.get(mine) === ids;
      return {
        note: noteOfDeliveries(deliveries),
        giveBack: () => void (ours() && held.delete(mine)),
        end() {
          if (key !== undefined || !ours()) return;
          held.delete(mine);
          queue.delivered(ids);
        },
      };
    },
    settled(scope, index, row) {
      held.delete(keyOf(scope, index));
      const ids = (row?.deliveries ?? []).map((delivery) => delivery.id);
      if (ids.length > 0) queue?.delivered(ids);
    },
  };
}
