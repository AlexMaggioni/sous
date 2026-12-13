// A connector that only polls, so describe lists no receive.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "poll-only",
  version: "1.0.0",
  async poll() {
    return { deliveries: [], cursor: "1" };
  },
});
