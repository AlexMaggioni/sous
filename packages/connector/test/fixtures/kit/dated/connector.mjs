// A poll that puts the Date header of the service's answer in its delivery's fields, or null when
// the answer has none. The kit's replay server sends no Date the recording does not give.

import { defineConnector } from "../tracker.mjs";

defineConnector({
  name: "dated",
  version: "1.0.0",
  async poll({ settings }) {
    const answer = await fetch(`${settings.api}/events`);
    const date = answer.headers.get("date");
    return { deliveries: [{ id: "1", source: "dated", kind: "opened", at: "2026-12-13T10:00:00Z", fields: { date }, raw: null }], cursor: "1" };
  },
});
