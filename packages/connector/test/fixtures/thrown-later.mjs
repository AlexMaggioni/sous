// A connector whose poll fails after it returned: from a timer, or with a rejection nobody handles.
// Its settings.how picks which.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "thrown-later",
  version: "1.0.0",
  poll({ settings }) {
    if (settings.how === "timer") {
      setTimeout(() => {
        throw new Error("The timer failed.");
      }, 10);
    } else {
      void Promise.reject(new Error("The rejection was not handled."));
    }
    return new Promise(() => {});
  },
});
