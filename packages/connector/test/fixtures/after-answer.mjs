// A connector whose poll fails again after the helper wrote its answer. Its settings.answer picks
// the answer, "deliveries" or "error". Its settings.after picks the failure after it:
//
// - "throw", the default: an error thrown from a chain of microtasks long enough to run once the
//   answer is written, and before the program exits.
// - "rejection": a rejection nobody handles, 20 ms after the answer. node reports such a rejection
//   only after the callbacks of process.nextTick, where a write to a pipe on Linux calls back, so
//   this case holds the write's callback 200 ms, as a slow reader would.

import { defineConnector } from "@sous-run/connector";

/** Throws the error after the given number of microtasks. */
function throwAfter(hops, error) {
  queueMicrotask(() => {
    if (hops === 0) throw error;
    throwAfter(hops - 1, error);
  });
}

defineConnector({
  name: "after-answer",
  version: "1.0.0",
  poll({ settings }) {
    if (settings.after === "rejection") {
      const write = process.stdout.write.bind(process.stdout);
      process.stdout.write = (chunk, done) => write(chunk, () => setTimeout(done, 200));
      setTimeout(() => void Promise.reject(new Error("The cleanup was rejected after the answer.")), 20);
    } else {
      throwAfter(1000, new Error("The cleanup failed after the answer."));
    }
    if (settings.answer === "error") throw new Error("The poll failed.");
    return { deliveries: [], cursor: "1" };
  },
});
