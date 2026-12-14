// The ClickUp connector's program, which sous runs as `node dist/main.js <verb>`.

import { defineConnector } from "@sous-run/connector";
import { clickup } from "./connector.js";

defineConnector(clickup);
