// The tracker that puts the time it polls in each delivery, so two runs differ: check 3 fails.

import { defineConnector, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async poll(call) {
    const answer = await tracker.poll(call);
    const now = `${new Date().toISOString()} ${process.hrtime.bigint()}`;
    return { ...answer, deliveries: answer.deliveries.map((delivery) => ({ ...delivery, fields: { ...delivery.fields, now } })) };
  },
});
