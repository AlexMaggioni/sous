// The program sous runs: `node dist/main.js <verb>`, as package.json's sousConnector names it.

import { defineConnector } from "@sous-run/connector";
import { connector } from "./connector.js";

defineConnector(connector);
