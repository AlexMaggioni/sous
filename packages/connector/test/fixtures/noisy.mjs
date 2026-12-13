// A connector whose poll writes with every method of console before it answers.

import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "noisy",
  version: "1.0.0",
  poll() {
    console.log("log line");
    console.info("info line");
    console.debug("debug line");
    console.table([{ table: "line" }]);
    console.dir({ dir: "line" });
    console.dirxml("dirxml line");
    console.group("group line");
    console.groupEnd();
    console.count("count line");
    console.time("time line");
    console.timeLog("time line");
    return { deliveries: [], cursor: "1" };
  },
});
