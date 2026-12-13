// Triggers of sous: outside events that start runs. The package reaches the engine only through
// the server's API, with the sdk's client. docs/features/triggers/DESIGN.md describes it, and
// README.md names what each file holds.

import type { PartFactory } from "@sous-run/sdk";
import { makePart } from "./part.js";

/** What a test may change of the part. */
export interface TriggersOptions {
  /** The clock. Left out, the time now. */
  now?: () => Date;
  /** The named secrets of ~/.sous/secrets.env, by name, which a connector trigger's secrets key picks from. Left out, none. */
  secrets?: () => Record<string, string>;
}

/** The triggers part that `sous serve` gives the server. */
export function triggersPart(options: TriggersOptions = {}): PartFactory {
  const now = options.now ?? (() => new Date());
  const secrets = options.secrets ?? (() => ({}));
  return (context) => makePart(context, now, secrets);
}
