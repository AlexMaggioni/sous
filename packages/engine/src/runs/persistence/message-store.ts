// The run's message store: the QueueStore on a file of one JSON line per message, in the folder of
// the run the person started, so the run and its nested runs share one order. The file is made with
// the first message. Each call reads the file again, so a message another process or store wrote
// counts too. A message to several recipients is one entry each, written one by one, and storing
// it again writes each entry the file lacks, so a say a dying worker tore is whole after the replay.
// A message counts as delivered once the steps module marks it: a row this worker kept
// or replayed lists it. A row that a resume does not replay, such as one of a turn whose script
// changed, counts for nothing. A message stored and not delivered when a worker dies waits for the
// next worker.

import { crashPoint } from "../../crash-points.js";
import { appendJsonLineDurably, readJsonLines } from "../../json-file.js";
import { perRecipient, undelivered, type QueuedMessage, type QueueStore } from "../../protocol/queue.js";

/** Every message stored in `file`, delivered or not, in the store's order. None when the file is missing. */
export function storedMessages(file: string): QueuedMessage[] {
  return readJsonLines<QueuedMessage>(file).sort((a, b) => a.order - b.order);
}

/** The store on `file`, with nothing delivered yet. The order goes on from the highest stored. */
export function openMessageStore(file: string): QueueStore {
  const delivered = new Set<string>();
  const stored = () => storedMessages(file);
  return {
    append(message) {
      const now = stored();
      let next = now.reduce((highest, one) => Math.max(highest, one.order + 1), 0);
      // A recipient's entry stored already comes back as it is. A worker that died between two
      // entries left the others unwritten, so each of those is written now, with the next order.
      return perRecipient(message, 0).map((entry) => {
        const known = now.find((one) => one.id === entry.id);
        if (known) return known;
        const one = { ...entry, order: next++ };
        appendJsonLineDurably(file, one);
        crashPoint("store", { label: one.to.label, scope: one.to.scope, ids: [one.id] });
        return one;
      });
    },
    undelivered: (to) => undelivered(stored(), delivered, to),
    delivered(ids) {
      for (const id of ids) delivered.add(id);
    },
  };
}
