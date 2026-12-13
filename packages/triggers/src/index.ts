// Triggers of sous: outside events that start runs. The package reaches the engine only through
// the server's API, with the sdk's client. docs/features/triggers/DESIGN.md describes it, and
// README.md names what each file holds.

import type { PartFactory } from "@sous-run/sdk";
import { makePart } from "./part.js";

/** What a test may change of the part. */
export interface TriggersOptions {
  /** The clock. Left out, the time now. */
  now?: () => Date;
  /** How long the doctor waits for a connector's describe, in milliseconds. Left out, 10 seconds. */
  describeLimitMs?: number;
}

/** The triggers part that `sous serve` gives the server. */
export function triggersPart(options: TriggersOptions = {}): PartFactory {
  const now = options.now ?? (() => new Date());
  return (context) => makePart(context, { now, describeLimitMs: options.describeLimitMs });
}

// The connector runner's call layer and where a connector comes from (design 6.1 and 6.2). Ticket
// 11b of the build wires them into the triggers part.
export { callConnector, connectorEnv, Lanes, type ConnectorCall } from "./runner.js";
export { connectorEntry, type ConnectorEntry } from "./connector-entry.js";
