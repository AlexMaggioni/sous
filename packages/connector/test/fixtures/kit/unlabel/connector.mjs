// A report that removes a label with a DELETE that sends a body, which a DELETE must not.

import { defineConnector } from "../tracker.mjs";

defineConnector({
  name: "unlabel",
  version: "1.0.0",
  async report({ settings }) {
    const answer = await fetch(`${settings.api}/labels/sous`, { method: "DELETE", body: JSON.stringify({ label: "sous" }) });
    if (!answer.ok) throw new Error(`The service answered ${answer.status} to the DELETE.`);
  },
});
