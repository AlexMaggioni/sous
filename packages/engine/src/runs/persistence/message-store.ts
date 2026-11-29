// The run's message store: the QueueStore on a file of one JSON line per message, in the folder of
// the run the person started, so the run and its nested runs share one order. The file is made with
// the first message. Each call reads the file again, so a message another process or store wrote
// counts too. A message counts as delivered once the steps module marks it: a row this worker kept
// or replayed lists it. A row that a resume does not replay, such as one of a turn whose script
// changed, counts for nothing. A message stored and not delivered when a worker dies waits for the
// next worker.

import { appendJsonLineDurably, readJsonLines } from "../../json-file.js";
import { perRecipient, undelivered, type QueuedMessage, type QueueStore } from "../../protocol/queue.js";

/** The store on `file`, with nothing delivered yet. The order goes on from the highest stored. */
export function openMessageStore(file: string): QueueStore {
  const delivered = new Set<string>();
  const stored = () => readJsonLines<QueuedMessage>(file);
  return {
    append(message) {
      const now = stored();
      const made = perRecipient(message, now.reduce((next, one) => Math.max(next, one.order + 1), 0));
      const ids = new Set(made.map((one) => one.id));
      const known = now.filter((one) => ids.has(one.id));
      if (known.length > 0) return known;
      for (const one of made) appendJsonLineDurably(file, one);
      return made;
    },
    undelivered: (to) => undelivered(stored(), delivered, to),
    delivered(ids) {
      for (const id of ids) delivered.add(id);
    },
  };
}
