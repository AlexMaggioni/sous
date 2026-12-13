// The Jira connector program: `node dist/main.js <verb>`, as package.json's sousConnector names it.

import { defineConnector } from "@sous-run/connector";
import { jira } from "./connector.js";

defineConnector(jira);
