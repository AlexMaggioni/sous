// Whether a connector reports (triggers design 3.1, 7 and choice 45). A trigger with no `report`
// key reports to its source only when the source's connector answers describe with a report verb.
// The reports ask before a run's first report, through the trigger's lane.

import { resolve } from "node:path";
import type { Delivery, Verb } from "@sous-run/connector";
import { connectorEntry, npmPackage } from "./connector-entry.js";
import { callConnector, connectorEnv } from "./runner.js";
import type { Store } from "./store.js";

/** The verbs a connector defines besides describe. */
type Verbs = Exclude<Verb, "describe">[];

/** What a describe gives when the part stopped before its turn in the lane. */
const SKIPPED = Symbol("skipped");

/** The run whose connector is asked, as the reports follow it. */
export interface AskingRun {
  run: string;
  /** The trigger's key, which names its lane. */
  key: string;
  project: string;
  trigger: string;
  delivery: Delivery;
  target: { connector: string };
}

/** The run's first report, whose tries a failed ask counts. */
export interface AskingReport {
  tries: number;
  next?: string;
}

export interface AskOptions {
  store: Store;
  /** The sous home, where the installed npm connectors are. */
  home: string;
  now: () => Date;
  /** Runs a connector call of a trigger, by its key, after the trigger's other calls. */
  lane: <T>(key: string, call: () => Promise<T>) => Promise<T>;
  /** The server's environment, which each connector program's is built from. */
  base: () => Record<string, string | undefined>;
  describeLimitMs: number;
  /** The waits before each try again of a failed report. */
  retries: number[];
  /** Whether the part stopped. */
  stopped: () => boolean;
}

/**
 * What an ask tells the reports to do: send the run's reports now, drop them, wait for the next
 * try of the first report, or nothing, since the part stopped.
 */
export type Asked = "send" | "drop" | "wait" | "skipped";

/**
 * The ask of a part's reports. The rules:
 *
 * - describe runs through the trigger's lane with no secret and the limit `describeLimitMs`.
 * - A local folder is asked for each run, since its files may change at any time. An npm
 *   connector at its exact version is asked until it answers, and its answer is kept for the
 *   part's life. Runs of one trigger share a describe under way. A run of another trigger asks in
 *   its own lane, so one trigger's lane never holds back another's (design 6.1).
 * - An answer with a report verb gives `send`, and the first report starts its tries again.
 *   One without gives `drop`, with no line.
 * - A failure, a describe past its limit, or an entry not found, is a failed try of the first
 *   report with no line: `wait` until its next try at the retry waits. After the last, `drop`,
 *   with one error line in the log, then no other line for that connector until it answers.
 */
export function createAsk({ store, home, now, lane, base, describeLimitMs, retries, stopped }: AskOptions) {
  /** The verbs each npm connector answered, by its setting. */
  const answered = new Map<string, Verbs>();
  /** The describe under way of each trigger's npm connector, by the trigger's key and the setting. */
  const pending = new Map<string, Promise<Verbs | typeof SKIPPED>>();
  /** The connectors whose failed describe dropped a run's reports with a line, since they last answered. */
  const silenced = new Set<string>();

  function describe(one: AskingRun, entry: string): Promise<Verbs | typeof SKIPPED> {
    return lane(one.key, async () => {
      if (stopped()) return SKIPPED;
      // An npm connector another trigger's run asked while this one waited is not asked again.
      const kept = answered.get(one.target.connector);
      if (kept) return kept;
      const answer = await callConnector({ entry, verb: "describe", request: {}, env: connectorEnv(base(), {}), name: one.target.connector, timeoutMs: describeLimitMs });
      return answer.verbs;
    });
  }

  /** The verbs of the run's connector, the sentence of why there are none, or SKIPPED. */
  async function verbsOf(one: AskingRun): Promise<Verbs | string | typeof SKIPPED> {
    const setting = one.target.connector;
    const found = connectorEntry(setting, one.project, home, one.trigger);
    if ("problem" in found) return found.problem;
    if (npmPackage(setting) === undefined) return describe(one, found.entry).catch((error: Error) => error.message);
    const kept = answered.get(setting);
    if (kept) return kept;
    const key = `${one.key}\n${setting}`;
    let asked = pending.get(key);
    if (!asked) {
      const call = describe(one, found.entry);
      asked = call;
      pending.set(key, call);
      const done = () => {
        if (pending.get(key) === call) pending.delete(key);
      };
      call.then((verbs) => {
        if (verbs !== SKIPPED) answered.set(setting, verbs);
        done();
      }, done);
    }
    try {
      return await asked;
    } catch (error) {
      return (error as Error).message;
    }
  }

  return async function ask(one: AskingRun, report: AskingReport): Promise<Asked> {
    const verbs = await verbsOf(one);
    if (verbs === SKIPPED) return "skipped";
    const connector = npmPackage(one.target.connector) ? one.target.connector : resolve(one.project, one.target.connector);
    if (typeof verbs !== "string") {
      silenced.delete(connector);
      if (!verbs.includes("report")) return "drop";
      report.tries = 0;
      delete report.next;
      return "send";
    }
    report.tries += 1;
    const wait = retries[report.tries - 1];
    if (wait !== undefined) {
      report.next = new Date(now().getTime() + wait).toISOString();
      return "wait";
    }
    if (!silenced.has(connector)) {
      silenced.add(connector);
      store.log({
        at: now().toISOString(),
        project: one.project,
        trigger: one.trigger,
        outcome: "error",
        delivery: one.delivery.id,
        ...(one.delivery.item ? { item: one.delivery.item } : {}),
        run: one.run,
        why: `${verbs} sous asked the connector for its verbs ${report.tries} times, and dropped the run's reports. Until the connector answers describe, sous drops the reports of its other runs with no line.`,
      });
    }
    return "drop";
  };
}
