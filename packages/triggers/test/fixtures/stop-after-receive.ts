// A program the receive stop test runs in a child process, since a stop that spins on settled
// promises never lets a timer of its own process fire. It turns a receiving trigger on, holds the
// engine's answer to the run request, sends one accepted hook, and once the run is asked for, stops
// the part, with a 200 ms timer that frees the engine's answer. It prints "stopped" when the stop
// returns, then exits.

import { fileURLToPath } from "node:url";
import { triggersPart } from "../../src/index.js";
import { setup } from "../helpers/part.js";
import { until } from "../helpers/poll.js";
import { tempFolder } from "../helpers/stand-in.js";

const RECEIVER = fileURLToPath(new URL("./receiver", import.meta.url));
const dir = tempFolder();
const file = `triggers:
  hooked:
    connector: ${JSON.stringify(RECEIVER)}
    settings: ${JSON.stringify({ dir, mode: "accept" })}
    secrets: [RECEIVER_SECRET]
    workflow: build
`;
const s = await setup(triggersPart, file, new Date("2027-01-04T10:00:00.000Z"));
await s.secrets("RECEIVER_SECRET=receiver-secret-1\n");
let open = () => {};
const gate = new Promise<void>((resolve) => (open = resolve));
s.engine.answer = async (_start, index) => {
  await gate;
  return { status: 201, json: { id: `run-${index + 1}` } };
};
await s.call("POST", ["on"], { body: { project: s.project, names: ["hooked"] } });
const answer = s.hook([s.hash, "hooked"], { body: JSON.stringify({ ids: ["one"] }) });
await until(() => s.engine.starts.length === 1, "the run request");
setTimeout(open, 200);
await s.part.stop!();
process.stdout.write("stopped\n");
await answer;
await s.close();
process.exit(0);
