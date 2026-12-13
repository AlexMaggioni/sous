// Triggers of sous: outside events that start runs. The package reaches the engine only through
// the server's API, with the sdk's client. docs/features/triggers/DESIGN.md describes it.

/** The triggers part that `sous serve` gives the server. Ticket 4 of the build makes it. */
export function triggersPart(): never {
  throw new Error("The triggers part is not built yet.");
}

// The connector runner's call layer and where a connector comes from (design 6.1 and 6.2). Ticket
// 11b of the build wires them into the triggers part.
export { callConnector, connectorEnv, Lanes, type ConnectorCall } from "./runner.js";
export { connectorEntry, type ConnectorEntry } from "./connector-entry.js";
