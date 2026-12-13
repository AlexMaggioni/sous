// A connector that only receives, which a test steers with settings.mode and files in settings.dir.
//
// Each receive appends "start" to calls.log in settings.dir, waits while the file hold exists
// there, and appends "end" before it answers. With mode "fail" it throws a sentence that holds
// the value of RECEIVER_SECRET. With mode "refuse" it refuses with a why that holds the value.
// Otherwise it accepts the deliveries of the JSON body's ids, each titled with the query's q and
// with the x-note header as its body.

import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "receiver",
  version: "1.0.0",
  secrets: { receive: ["RECEIVER_SECRET"] },
  async receive({ settings, headers, query, body, secrets }) {
    const calls = join(settings.dir, "calls.log");
    appendFileSync(calls, "start\n");
    while (existsSync(join(settings.dir, "hold"))) await new Promise((resolve) => setTimeout(resolve, 20));
    appendFileSync(calls, "end\n");
    if (settings.mode === "fail") throw new Error(`The service refused ${secrets.RECEIVER_SECRET}.`);
    if (settings.mode === "refuse") return { accept: false, why: `The proof is not ${secrets.RECEIVER_SECRET}.` };
    const { ids } = JSON.parse(body.toString("utf8"));
    const deliveries = ids.map((id) => ({
      id,
      source: "receiver",
      kind: "opened",
      title: query.q,
      body: headers["x-note"],
      at: "2027-01-04T10:00:00.000Z",
      raw: null,
    }));
    return { accept: true, deliveries };
  },
});
