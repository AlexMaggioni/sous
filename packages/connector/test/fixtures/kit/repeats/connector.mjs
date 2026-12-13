// The tracker that keeps the cursor's own event, which the tracker's list includes, so a restart
// gives an id of the poll before again: check 5 fails.

import { defineConnector, delivery, events, tracker } from "../tracker.mjs";

defineConnector({
  ...tracker,
  async poll({ settings, cursor, secrets }) {
    const list = await events(settings, cursor, secrets.TRACKER_TOKEN);
    return { deliveries: list.map(delivery), cursor: String(list.at(-1)?.id ?? cursor ?? 0) };
  },
});
