// The webhooks of connector triggers without poll (triggers design 4.2, last paragraph, and 6.1).
// The hook hands the request to the receiver, which runs the connector's receive in the trigger's
// lane, one call at a time per trigger, and sends each delivery receive accepts through the
// pipeline, in that lane too.

import type { TriggerLogLine, TriggerOutcome } from "@sous-run/sdk";
import { connectorEntry } from "./connector-entry.js";
import type { Trigger } from "./file.js";
import { namedSecrets, serverEnv, triggerKey } from "./home.js";
import type { Pipeline } from "./pipeline.js";
import type { Place } from "./request.js";
import { callConnector, connectorEnv, type Lanes, masked } from "./runner.js";
import type { Store } from "./store.js";
import type { HookCall } from "./webhook.js";

/**
 * What became of a webhook: the log lines of the deliveries receive accepted, in order, or the
 * answer to give with its outcome and the log's sentence. `told` is what an error tells the sender.
 */
export type Received = { taken: TriggerLogLine[] } | { status: number; outcome: TriggerOutcome; why: string; told?: string };

/** What an error tells the sender, who learns nothing of the server's files or the connector's sentences. */
const NOT_NOW = "The trigger's connector cannot take this hook now, so send it again later.";

export interface ReceiverInputs {
  /** The lanes of the part, one call at a time per trigger key, which the poller shares. */
  lanes: Lanes;
  store: Store;
  pipeline: Pipeline;
  /** The sous home, where secrets.env lives. */
  home: string;
  /** The named secrets of secrets.env, by name, or the sentence that says why the file does not read. */
  secrets: () => { secrets: Record<string, string> } | { problem: string };
}

/** The receiver of a part. */
export function createReceiver({ lanes, store, pipeline, home, secrets }: ReceiverInputs) {
  /** The receives under way. */
  const under = new Set<Promise<unknown>>();

  /** Whether the trigger is still on, since the time `on`. */
  const stillOn = (place: Place, trigger: Trigger, on: string) =>
    store.on().some((entry) => entry.project === place.project && entry.trigger === trigger.name && entry.at === on);

  /**
   * The call of one webhook and the deliveries it gives, in the trigger's lane. A trigger turned
   * off while they are taken takes no more of them.
   */
  async function inLane(place: Place, trigger: Trigger, call: HookCall, on: string): Promise<Received> {
    const connector = trigger.connector!;
    const error = (why: string, told = NOT_NOW) => ({ status: 503, outcome: "error" as const, why, told });
    const found = connectorEntry(connector, place.project, home, trigger.name);
    if ("problem" in found) return error(found.problem);
    let given: Record<string, string>;
    try {
      given = trigger.secrets?.length ? namedSecrets(home, secrets(), trigger.secrets) : {};
    } catch (failure) {
      return error((failure as Error).message, "The server cannot check this hook's proof now.");
    }
    const values = Object.values(given);
    const request = { settings: trigger.settings ?? {}, headers: call.headers, query: Object.fromEntries(call.query), body64: call.body.toString("base64") };
    let answer;
    try {
      answer = await callConnector({ entry: found.entry, verb: "receive", name: connector, request, env: connectorEnv(serverEnv(), given), mask: values });
    } catch (failure) {
      return error((failure as Error).message);
    }
    if (!stillOn(place, trigger, on)) return { status: 404, outcome: "refused", why: `${trigger.name} was turned off while its connector took the hook.` };
    if (!answer.accept) return { status: 401, outcome: "refused", why: masked(`The connector ${connector} refused the hook: ${answer.why}`, values) };
    const taken: TriggerLogLine[] = [];
    for (const delivery of answer.deliveries) {
      if (!stillOn(place, trigger, on)) break;
      taken.push(await pipeline.take(place, trigger, delivery));
    }
    return { taken };
  }

  return {
    /**
     * Hands a webhook of a connector trigger turned on at `on` to its connector, in the trigger's
     * lane, after any call of the trigger under way. The answers:
     *
     * - A connector folder with a problem, a secrets.env that does not read, a secret the file
     *   lacks, or a receive that fails, as one with no receive does: 503 with `error` (choice 29).
     *   The log gets the sentence, with each secret value as ***, and the sender a sentence of its
     *   own.
     * - A trigger turned off while receive ran: 404 with `refused`, and no delivery is taken.
     * - `accept: false`: 401 with `refused`, and the log gets the connector's why, masked.
     * - `accept: true`: each delivery through the pipeline, one at a time in the order receive gave
     *   them, until the trigger is off (choice 43). The answer has the lines of those taken.
     */
    async receive(place: Place, trigger: Trigger, call: HookCall, on: string): Promise<Received> {
      const whole = lanes.run(triggerKey(place.hash, trigger.name), () => inLane(place, trigger, call, on));
      under.add(whole);
      void whole.catch(() => undefined).finally(() => under.delete(whole));
      return whole;
    },
    /** Waits for the receives under way, and for the run requests of their deliveries. */
    async stop(): Promise<void> {
      while (under.size) await Promise.allSettled([...under]);
    },
  };
}
