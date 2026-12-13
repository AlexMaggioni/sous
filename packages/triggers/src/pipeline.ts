// What happens to a delivery (triggers design 4.4). A trigger's deliveries go one at a time, in
// the order they came, through bot, duplicate, filtered and busy, then the request for a run. The
// id is saved as seen before the run is asked for, so a crash between the two never starts it
// twice. A clock trigger keeps no seen ids: the minute it last fired keeps a minute from firing
// twice. A run made for an item joins the item's runs before the next delivery is taken. Each
// delivery appends one line to the delivery log.

import type { Delivery } from "@sous-run/connector";
import { type Client, SousError, type Started, type TriggerLogLine, type TriggerOutcome } from "@sous-run/sdk";
import type { Trigger } from "./file.js";
import { failingPath } from "./filter.js";
import { addRun, busy } from "./items.js";
import { type Place, runRequest } from "./request.js";
import { triggerKey } from "./home.js";
import type { Store } from "./store.js";

/** Why a check stops a delivery, or nothing when it passes every one. */
export interface Stop {
  outcome: TriggerOutcome;
  why: string;
}

/**
 * The checks before the request for a run: `bot`, then `duplicate` against `seen`, then
 * `filtered`. `busy` comes after, from items.ts, since it asks the API. Pure.
 */
export function check(trigger: Trigger, delivery: Delivery, seen: Record<string, string>): Stop | undefined {
  if (delivery.actor?.bot) return { outcome: "bot", why: `${delivery.actor.name} is a bot.` };
  const at = seen[delivery.id];
  if (at !== undefined) return { outcome: "duplicate", why: `The trigger saw ${delivery.id} at ${at}.` };
  const path = failingPath(trigger.when, delivery);
  if (path !== undefined) return { outcome: "filtered", why: `when ${path} does not hold.` };
  return undefined;
}

/** A line of the log for a delivery, with only the fields it has. */
function lineOf(at: Date, place: Place, trigger: Trigger, delivery: Delivery, outcome: TriggerOutcome, more: { run?: string; why?: string }): TriggerLogLine {
  const line: TriggerLogLine = { at: at.toISOString(), project: place.project, trigger: trigger.name, outcome, delivery: delivery.id };
  if (delivery.item) line.item = delivery.item;
  if (delivery.title) line.title = delivery.title;
  if (more.run) line.run = more.run;
  if (more.why) line.why = more.why;
  return line;
}

/** What the pipeline calls once a run request answers started or queued. */
export type OnRun = (place: Place, trigger: Trigger, delivery: Delivery, run: string, queued: boolean) => void;

/**
 * Why a run request got no answer: the time limit of `limit` ms passed, or the call failed. After
 * the limit the server may still start the run, and the id is already seen, so the sentence says
 * where to look.
 */
function unanswered(error: unknown, limit: number): string {
  if ((error as Error).name === "TimeoutError") {
    const seconds = limit / 1000;
    return `The server did not answer the run request within ${seconds} second${seconds === 1 ? "" : "s"}. The run may have started: sous status shows it.`;
  }
  return `The server did not answer: ${(error as Error).message}`;
}

/**
 * The pipeline of the part: it takes each delivery of a trigger after the ones before it. `limit`
 * is the time limit of the client's calls, in ms, for the log's sentence. Left out, 2 minutes.
 * `onRun` hears of each run a request started or queued.
 */
export function createPipeline({
  client,
  store,
  now,
  limit = 120_000,
  onRun,
}: {
  client: Client;
  store: Store;
  now: () => Date;
  limit?: number;
  onRun?: OnRun;
}) {
  /** The last delivery taken of each trigger, by its key, which the next one waits for. */
  const queues = new Map<string, Promise<unknown>>();

  /** Takes one delivery through the checks and the request, and logs it. */
  async function run(place: Place, trigger: Trigger, delivery: Delivery, replay: boolean): Promise<TriggerLogLine> {
    const key = triggerKey(place.hash, trigger.name);
    if (!replay) store.save(key, delivery);
    const stop = check(trigger, delivery, store.state(key, now()).seen) ?? (await busy(client, store, key, delivery.item));
    if (stop) {
      const line = lineOf(now(), place, trigger, delivery, stop.outcome, { why: stop.why });
      store.log(line);
      return line;
    }
    if (trigger.source !== "clock") {
      store.changeState(key, now(), (state) => {
        state.seen[delivery.id] = now().toISOString();
      });
    }
    let answer: Started;
    try {
      answer = await client.runs.start(runRequest({ ...place, trigger, delivery }).request);
    } catch (error) {
      const why = error instanceof SousError ? error.message : unanswered(error, limit);
      const line = lineOf(now(), place, trigger, delivery, "failed", { why });
      store.log(line);
      return line;
    }
    // The engine sets `queued` on a run that waits for a slot (dispatcher, design 9).
    const queued = answer.queued !== undefined;
    const line = lineOf(now(), place, trigger, delivery, queued ? "queued" : "started", { run: answer.id });
    let unwritten: string | undefined;
    if (delivery.item) {
      try {
        addRun(store, key, delivery.item, answer.id, now());
      } catch (error) {
        unwritten = `sous could not write ${store.itemsPath}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}. Run ${answer.id} is not among the runs of ${delivery.item}, so a later delivery on the item may start a second run.`;
      }
    }
    store.log(line);
    if (unwritten) store.log(lineOf(now(), place, trigger, delivery, "error", { run: answer.id, why: unwritten }));
    onRun?.(place, trigger, delivery, answer.id, queued);
    return line;
  }

  return {
    /**
     * Takes a delivery after the trigger's others. A replay, such as a fire, is not saved among
     * the trigger's deliveries.
     */
    take(place: Place, trigger: Trigger, delivery: Delivery, options: { replay?: boolean } = {}): Promise<TriggerLogLine> {
      const key = triggerKey(place.hash, trigger.name);
      const taken = (queues.get(key) ?? Promise.resolve()).then(() => run(place, trigger, delivery, options.replay ?? false));
      const settled = taken.catch(() => undefined);
      queues.set(key, settled);
      void settled.then(() => {
        if (queues.get(key) === settled) queues.delete(key);
      });
      return taken;
    },
    /** Waits for every delivery taken so far. */
    async idle(): Promise<void> {
      while (queues.size) await Promise.all(queues.values());
    },
  };
}

/** The pipeline of a part. */
export type Pipeline = ReturnType<typeof createPipeline>;
