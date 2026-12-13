// The polls of connector triggers (triggers design 6.1). The tick hands the poller each trigger
// that is on and has a connector and a poll, and the poller starts the trigger's poll when its
// time came, without waiting for it: at the first tick after the trigger turns on, then every poll
// after the last poll ended, or at the retry time after a failure. Each trigger has one connector
// call at a time, in its lane, so a slow connector holds back only its own trigger.

import { createHash } from "node:crypto";
import type { Client, TriggerLogLine, TriggerOutcome } from "@sous-run/sdk";
import { connectorEntry } from "./connector-entry.js";
import type { Trigger } from "./file.js";
import { homeFiles, serverEnv, triggerKey } from "./home.js";
import type { Pipeline } from "./pipeline.js";
import type { Place } from "./request.js";
import { callConnector, connectorEnv, Lanes, masked } from "./runner.js";
import type { Store } from "./store.js";

/** The wait after a first failure, and the most a wait grows to, in milliseconds. */
const RETRY_FIRST_MS = 30_000;
const RETRY_MOST_MS = 30 * 60_000;

/** The failures in a row that send a desktop notification. */
const NOTIFY_AFTER = 3;

/** The most a trigger whose connector folder has a problem waits before it checks the folder again. */
const RECHECK_MS = 60_000;

/** The wait after the n-th failure in a row, n from 1: 30 seconds, doubled each time, at most 30 minutes. */
function retryAfter(failures: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_MOST_MS);
}

/** A value with the keys of each object in it sorted, at every depth, so JSON gives it one text. */
function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== "object" || value === null) return value;
  const object = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(object)
      .sort()
      .map((key) => [key, sortedKeys(object[key])]),
  );
}

/**
 * What the cursor belongs to: the connector, its settings, and when the trigger turned on. The
 * settings' keys count in no order, so a file that only reorders them keeps the cursor.
 */
function cursorFor(trigger: Trigger, on: string): string {
  return createHash("sha256")
    .update(JSON.stringify([trigger.connector, sortedKeys(trigger.settings ?? {}), on]))
    .digest("hex");
}

/** A line of the log that names no delivery. */
function noteOf(at: Date, place: Place, trigger: Trigger, outcome: TriggerOutcome, why: string): TriggerLogLine {
  return { at: at.toISOString(), project: place.project, trigger: trigger.name, outcome, why };
}

/** "1 delivery", "2 deliveries". */
const deliveries = (count: number) => (count === 1 ? "1 delivery" : `${count} deliveries`);

export interface PollerInputs {
  client: Client;
  store: Store;
  pipeline: Pipeline;
  now: () => Date;
  /** The sous home, where secrets.env lives. */
  home: string;
  /** The named secrets of secrets.env, by name, or the sentence that says why the file does not read. */
  secrets: () => { secrets: Record<string, string> } | { problem: string };
}

/** The poller of a part. */
export function createPoller({ client, store, pipeline, now, home, secrets }: PollerInputs) {
  const lanes = new Lanes();
  /** When each trigger polls next, in milliseconds, for the time it turned on. */
  const plans = new Map<string, { on: string; next: number }>();
  /** The polls under way. */
  const polls = new Set<Promise<void>>();
  const secretsFile = homeFiles(home).secrets;
  let stopped = false;

  const plan = (key: string, on: string, wait: number) => plans.set(key, { on, next: now().getTime() + wait });

  /**
   * The secrets the trigger names, with their values. A secrets.env that does not read throws the
   * reader's sentence, and a name the file lacks throws a sentence too, so the poll fails.
   */
  function secretsOf(trigger: Trigger): Record<string, string> {
    const names = trigger.secrets ?? [];
    if (!names.length) return {};
    const read = secrets();
    if ("problem" in read) throw new Error(read.problem);
    const all = read.secrets;
    const given: Record<string, string> = {};
    for (const name of names) {
      const value = all[name];
      if (value === undefined) throw new Error(`The trigger names the secret ${name}, and ${secretsFile} has no ${name}.`);
      given[name] = value;
    }
    return given;
  }

  /** Whether the trigger is still on, since the time `on`. */
  const stillOn = (place: Place, trigger: Trigger, on: string) =>
    store.on().some((entry) => entry.project === place.project && entry.trigger === trigger.name && entry.at === on);

  /**
   * Counts a failure, notifies after the third in a row, plans the retry and logs the error. The
   * failures in a row belong to the time the trigger turned on: turned on again, it counts from
   * none. It throws when the trigger's state does not read or write.
   */
  async function failed(place: Place, trigger: Trigger, on: string, why: string): Promise<void> {
    const key = triggerKey(place.hash, trigger.name);
    let failures = 0;
    let notify = false;
    store.changeState(key, now(), (state) => {
      if (state.failuresFor !== on) {
        delete state.notified;
        state.failures = 0;
      }
      failures = (state.failures ?? 0) + 1;
      state.failures = failures;
      state.failuresFor = on;
      notify = failures >= NOTIFY_AFTER && !state.notified;
    });
    if (notify) {
      try {
        await client.notify({ title: `sous: the trigger ${trigger.name} fails`, text: `${place.project}: ${trigger.name} failed ${failures} polls in a row. ${why}` });
        store.changeState(key, now(), (state) => {
          state.notified = true;
        });
      } catch {
        // The next failure tries again.
      }
    }
    plan(key, on, retryAfter(failures));
    store.log(noteOf(now(), place, trigger, "error", why));
  }

  /** Logs that the trigger's state does not read or write, and tries again after RETRY_FIRST_MS. */
  function stateFailed(place: Place, trigger: Trigger, on: string, error: unknown, values: string[]): void {
    const key = triggerKey(place.hash, trigger.name);
    plan(key, on, RETRY_FIRST_MS);
    const why = `sous could not read or write the trigger's state in ${homeFiles(home).state(key)}: ${(error as Error).message}`;
    store.log(noteOf(now(), place, trigger, "error", masked(why, values)));
  }

  /**
   * One poll. The first after the trigger turned on, or after its connector or settings changed,
   * has no cursor: it is the baseline, whose deliveries start nothing and are not saved. A later
   * poll's deliveries go through the pipeline in order, and the cursor is saved after them, so a
   * poll repeated after a crash meets the ids it saw. An answer that comes after the trigger
   * turned off, or off and on again, is dropped: it takes no delivery and saves no cursor. A
   * trigger turned off while the deliveries are taken takes none after it, and saves no cursor
   * (choice 42). A call that fails after the trigger turned off is dropped in silence. A state
   * that does not read or write logs one error line.
   */
  async function poll(place: Place, trigger: Trigger, entry: string, on: string): Promise<void> {
    const key = triggerKey(place.hash, trigger.name);
    let values: string[] = [];
    try {
      try {
        const belongs = cursorFor(trigger, on);
        const state = store.state(key, now());
        const cursor = state.cursorFor === belongs && state.cursor !== undefined ? state.cursor : null;
        const given = secretsOf(trigger);
        values = Object.values(given);
        const env = connectorEnv(serverEnv(), given);
        const request = { settings: trigger.settings ?? {}, cursor };
        const answer = await callConnector({ entry, verb: "poll", name: trigger.connector, request, env, mask: values });
        if (!stillOn(place, trigger, on)) return;
        if (cursor !== null) {
          for (const delivery of answer.deliveries) {
            if (!stillOn(place, trigger, on)) return;
            await pipeline.take(place, trigger, delivery);
          }
          if (!stillOn(place, trigger, on)) return;
        }
        store.changeState(key, now(), (changed) => {
          changed.cursor = answer.cursor;
          changed.cursorFor = belongs;
          delete changed.failures;
          delete changed.failuresFor;
          delete changed.notified;
        });
        plan(key, on, trigger.poll!);
        if (cursor === null) store.log(noteOf(now(), place, trigger, "baseline", `The first poll set the cursor and skipped ${deliveries(answer.deliveries.length)}.`));
      } catch (error) {
        if (stillOn(place, trigger, on)) await failed(place, trigger, on, masked((error as Error).message, values));
      }
    } catch (error) {
      stateFailed(place, trigger, on, error, values);
    }
  }

  /**
   * Keeps the problem of the trigger's connector folder: logs a new one once, and clears it once
   * the folder reads. A folder with a problem is checked again after the trigger's poll, or after
   * RECHECK_MS when that is sooner. A folder that reads polls.
   */
  async function check(place: Place, trigger: Trigger, on: string, found: ReturnType<typeof connectorEntry>): Promise<void> {
    const key = triggerKey(place.hash, trigger.name);
    const problem = "problem" in found ? found.problem : undefined;
    try {
      if (store.state(key, now()).problem !== problem) {
        store.changeState(key, now(), (state) => {
          if (problem === undefined) delete state.problem;
          else state.problem = problem;
        });
        if (problem !== undefined) store.log(noteOf(now(), place, trigger, "problem", problem));
      }
    } catch (error) {
      stateFailed(place, trigger, on, error, []);
      return;
    }
    if ("entry" in found) await poll(place, trigger, found.entry, on);
    else plan(key, on, Math.min(trigger.poll!, RECHECK_MS));
  }

  return {
    /**
     * Starts the poll of a trigger turned on at `on` when its time came, and returns without
     * waiting for it. While a call of the trigger is under way, a poll that comes due starts
     * nothing and waits in no queue. A trigger whose connector folder has a problem logs it once,
     * and polls again only once the folder reads.
     */
    tick(place: Place, trigger: Trigger, on: string): void {
      if (stopped || trigger.connector === undefined || trigger.poll === undefined) return;
      const key = triggerKey(place.hash, trigger.name);
      if (lanes.busy(key)) return;
      const planned = plans.get(key);
      if (planned?.on === on && planned.next > now().getTime()) return;
      const found = connectorEntry(trigger.connector, place.project);
      const started = lanes.run(key, () => check(place, trigger, on, found)).catch(() => undefined);
      polls.add(started);
      void started.then(() => polls.delete(started));
    },
    /** Starts no poll from now on, and waits for the polls under way. */
    async stop(): Promise<void> {
      stopped = true;
      while (polls.size) await Promise.all(polls);
    },
  };
}
