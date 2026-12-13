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
import { callConnector, connectorEnv, Lanes } from "./runner.js";
import type { Store } from "./store.js";

/** The wait after a first failure, and the most a wait grows to, in milliseconds. */
const RETRY_FIRST_MS = 30_000;
const RETRY_MOST_MS = 30 * 60_000;

/** The failures in a row that send a desktop notification. */
const NOTIFY_AFTER = 3;

/** The wait after the n-th failure in a row, n from 1: 30 seconds, doubled each time, at most 30 minutes. */
function retryAfter(failures: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** (failures - 1), RETRY_MOST_MS);
}

/** The sentence with each of the values replaced by ***, the longest first. */
function masked(sentence: string, values: string[]): string {
  let text = sentence;
  for (const value of values.filter(Boolean).sort((a, b) => b.length - a.length)) text = text.split(value).join("***");
  return text;
}

/** What the cursor belongs to: the connector, its settings, and when the trigger turned on. */
function cursorFor(trigger: Trigger, on: string): string {
  return createHash("sha256")
    .update(JSON.stringify([trigger.connector, trigger.settings ?? {}, on]))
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
  /** The named secrets of secrets.env, by name. */
  secrets: () => Record<string, string>;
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

  /** The secrets the trigger names, with their values. A name secrets.env lacks throws a sentence. */
  function secretsOf(trigger: Trigger): Record<string, string> {
    const names = trigger.secrets ?? [];
    if (!names.length) return {};
    const all = secrets();
    const given: Record<string, string> = {};
    for (const name of names) {
      const value = all[name];
      if (value === undefined) throw new Error(`The trigger names the secret ${name}, and ${secretsFile} has no ${name}.`);
      given[name] = value;
    }
    return given;
  }

  /** Counts a failure, notifies after the third in a row, plans the retry and logs the error. */
  async function failed(place: Place, trigger: Trigger, on: string, why: string): Promise<void> {
    const key = triggerKey(place.hash, trigger.name);
    let failures = 0;
    let notify = false;
    store.changeState(key, now(), (state) => {
      failures = (state.failures ?? 0) + 1;
      state.failures = failures;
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

  /**
   * One poll. The first after the trigger turned on, or after its connector or settings changed,
   * has no cursor: it is the baseline, whose deliveries start nothing and are not saved. A later
   * poll's deliveries go through the pipeline in order, and the cursor is saved after them, so a
   * poll repeated after a crash meets the ids it saw.
   */
  async function poll(place: Place, trigger: Trigger, entry: string, on: string): Promise<void> {
    const key = triggerKey(place.hash, trigger.name);
    const belongs = cursorFor(trigger, on);
    const state = store.state(key, now());
    const cursor = state.cursorFor === belongs && state.cursor !== undefined ? state.cursor : null;
    let values: string[] = [];
    try {
      const given = secretsOf(trigger);
      values = Object.values(given);
      const env = connectorEnv(serverEnv(), given);
      const answer = await callConnector({ entry, verb: "poll", name: trigger.connector, request: { settings: trigger.settings ?? {}, cursor }, env });
      if (cursor !== null) await Promise.all(answer.deliveries.map((delivery) => pipeline.take(place, trigger, delivery)));
      store.changeState(key, now(), (changed) => {
        changed.cursor = answer.cursor;
        changed.cursorFor = belongs;
        delete changed.failures;
        delete changed.notified;
      });
      plan(key, on, trigger.poll!);
      if (cursor === null) store.log(noteOf(now(), place, trigger, "baseline", `The first poll set the cursor and skipped ${deliveries(answer.deliveries.length)}.`));
    } catch (error) {
      await failed(place, trigger, on, masked((error as Error).message, values));
    }
  }

  return {
    /**
     * Starts the poll of a trigger turned on at `on` when its time came, and returns without
     * waiting for it. A trigger whose connector folder has a problem logs it once, and polls
     * again only once the folder reads.
     */
    tick(place: Place, trigger: Trigger, on: string): void {
      if (stopped || trigger.connector === undefined || trigger.poll === undefined) return;
      const key = triggerKey(place.hash, trigger.name);
      if (lanes.busy(key)) return;
      const planned = plans.get(key);
      if (planned?.on === on && planned.next > now().getTime()) return;
      const found = connectorEntry(trigger.connector, place.project);
      const problem = "problem" in found ? found.problem : undefined;
      if (store.state(key, now()).problem !== problem) {
        store.changeState(key, now(), (state) => {
          if (problem === undefined) delete state.problem;
          else state.problem = problem;
        });
        if (problem !== undefined) store.log(noteOf(now(), place, trigger, "problem", problem));
      }
      if (!("entry" in found)) {
        plan(key, on, trigger.poll);
        return;
      }
      const started = lanes.run(key, () => poll(place, trigger, found.entry, on)).catch(() => undefined);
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
