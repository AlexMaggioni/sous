// The tracker whose first poll answers no cursor: check 4 fails.

import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async poll(call) {
    const { deliveries, cursor } = await tracker.poll(call);
    return call.cursor === null ? { deliveries } : { deliveries, cursor };
  },
});
