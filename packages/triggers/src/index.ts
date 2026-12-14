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
  /** How long the doctor and the reports wait for a connector's describe, in milliseconds. Left out, 10 seconds. */
  describeLimitMs?: number;
  /** The time limit of each call the part makes to the server, such as a run request, in ms. Left out, 2 minutes. */
  requestLimit?: number;
  /** The lanes of the connector calls, one per trigger key. Left out, the part's own. */
  lanes?: Lanes;
}

/** The triggers part that `sous serve` gives the server. */
export function triggersPart(options: TriggersOptions = {}): PartFactory {
  const now = options.now ?? (() => new Date());
  const limit = options.requestLimit ?? 120_000;
  return (context) => makePart(context, { now, limit, describeLimitMs: options.describeLimitMs, lanes: options.lanes ?? new Lanes() });
}

// The lanes the part's `lanes` option takes, so a test can share them with its own calls.
export { Lanes } from "./runner.js";
