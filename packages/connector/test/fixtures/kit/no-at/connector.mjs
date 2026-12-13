// The tracker whose polled deliveries lack at: check 2 fails.

import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async poll(call) {
    const answer = await tracker.poll(call);
    return { ...answer, deliveries: answer.deliveries.map(({ at, ...delivery }) => delivery) };
  },
});
