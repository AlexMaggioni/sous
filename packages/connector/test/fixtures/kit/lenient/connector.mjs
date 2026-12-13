// The tracker that accepts a webhook with no signature header, and checks one that has it: check
// 6 fails when the kit leaves the proof out.

import { defineConnector, delivery, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async receive(call) {
    if (call.headers["x-tracker-signature"] === undefined) return { accept: true, deliveries: [delivery(JSON.parse(call.body.toString("utf8")))] };
    return tracker.receive(call);
  },
});
