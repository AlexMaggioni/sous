// The Linear connector's definition, which src/main.ts hands to defineConnector.

import type { ConnectorDefinition } from "@sous-run/connector";

export const connector: ConnectorDefinition = {
  name: "linear",
  version: "0.2.0",
  secrets: { poll: ["LINEAR_API_KEY"], receive: ["LINEAR_WEBHOOK_SECRET"], report: ["LINEAR_API_KEY"] },
  poll() {
    throw new Error("Not built yet.");
  },
  receive() {
    throw new Error("Not built yet.");
  },
  report() {
    throw new Error("Not built yet.");
  },
};
