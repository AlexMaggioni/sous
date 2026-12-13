// The program node runs for each call: `node dist/main.js <verb>`, with the request on stdin.
// defineConnector reads the call, gives each verb its own secrets and writes the answer.

import { defineConnector } from "@sous-run/connector";
import { connector } from "./connector.js";

defineConnector(connector);
