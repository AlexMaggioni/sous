// The program sous runs: `node dist/main.js <verb>`, the request on stdin.

import { defineConnector } from "@sous-run/connector";
import { connector } from "./connector.js";

defineConnector(connector);
