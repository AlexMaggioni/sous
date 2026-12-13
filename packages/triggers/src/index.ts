// Triggers of sous: outside events that start runs. The package reaches the engine only through
// the server's API, with the sdk's client. docs/features/triggers/DESIGN.md describes it, and
// README.md names what each file holds.

import type { PartFactory } from "@sous-run/sdk";
import { makePart } from "./part.js";
import { Lanes } from "./runner.js";

/** What a test may change of the part. */
export interface TriggersOptions {
  /** The clock. Left out, the time now. */
  now?: () => Date;
  /** The time limit of each call the part makes to the server, such as a run request, in ms. Left out, 2 minutes. */
  requestLimit?: number;
  /** The values of the named secrets. Left out, none, until the secrets file is read. */
  secrets?: () => Record<string, string>;
  /** The lanes of the connector calls, one per trigger key. Left out, the part's own. */
  lanes?: Lanes;
}

/** The triggers part that `sous serve` gives the server. */
export function triggersPart(options: TriggersOptions = {}): PartFactory {
  const now = options.now ?? (() => new Date());
  const limit = options.requestLimit ?? 120_000;
  const secrets = options.secrets ?? (() => ({}));
  return (context) => makePart(context, { now, limit, secrets, lanes: options.lanes ?? new Lanes() });
}

// The connector runner's call layer and where a connector comes from (design 6.1 and 6.2). Ticket
// 11b of the build wires them into the triggers part.
export { callConnector, connectorEnv, Lanes, type ConnectorCall } from "./runner.js";
export { connectorEntry, type ConnectorEntry } from "./connector-entry.js";
