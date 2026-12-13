// A connector whose poll returns a promise that never settles, and leaves nothing for node to wait on.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "unsettled",
  version: "1.0.0",
  poll() {
    return new Promise(() => {});
  },
});
