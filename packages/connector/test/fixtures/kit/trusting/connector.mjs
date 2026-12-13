// The tracker that accepts every webhook without its signature: check 6 fails.

import { defineConnector, delivery, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async receive({ body }) {
    return { accept: true, deliveries: [delivery(JSON.parse(body.toString("utf8")))] };
  },
});
