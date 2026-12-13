// A queue in memory, for the tests of the dispatcher.

import type { Entry, Queue } from "../../src/index.js";

/** A queue in memory. It adds what it is given, twice if asked, so the dispatcher's own check shows. */
export function memoryQueue(start: Entry[] = []): Queue {
  const entries = [...start];
  return {
    add(entry, front) {
      if (front) entries.unshift(entry);
      else entries.push(entry);
    },
    list: () => [...entries],
    remove(id) {
      const index = entries.findIndex((entry) => entry.id === id);
      if (index < 0) return false;
      entries.splice(index, 1);
      return true;
    },
  };
}
