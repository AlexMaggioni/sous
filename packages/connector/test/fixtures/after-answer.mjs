// A connector whose poll throws again after the helper wrote its answer. Its settings.answer picks
// the answer, "deliveries" or "error". The error after it comes from a chain of microtasks long
// enough to run once the answer is written, and before the program exits.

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
    throwAfter(1000, new Error("The cleanup failed after the answer."));
    if (settings.answer === "error") throw new Error("The poll failed.");
    return { deliveries: [], cursor: "1" };
  },
});
