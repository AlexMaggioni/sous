// Reports (triggers design 7). The part follows each run a trigger started whose report target is
// not none. Every three seconds it reads the run's new events, turns its root status events into
// reports, and sends them to the target's connector one at a time, in order, with retries. A run
// that shows interrupted for five minutes gives one waiting report. reports.json keeps each run
// with the count of its events read and the reports still to send, so a restart loses none. A
// stop waits for a send under way and saves it. A report sent just before a crash or a kill,
// before reports.json saved that it went, goes again after the restart. A report never changes
// the run. A connector trigger with no `report` key reports to its source only when the source's
// connector answers describe with a report verb (design 3.1 and choice 45).

import type { Delivery, ReportRequest, ReportStatus } from "@sous-run/connector";
import { type Client, type EventView, type ResultView, SousError } from "@sous-run/sdk";
import { connectorEntry } from "./connector-entry.js";
import type { Trigger } from "./file.js";
import { triggerKey } from "./home.js";
import { createAsk } from "./report-verbs.js";
import type { Place } from "./request.js";
import { callConnector, connectorEnv, DESCRIBE_LIMIT_MS } from "./runner.js";
import type { Store } from "./store.js";

/**
 * Where a trigger's reports go, resolved from its `report` and its source when the run is
 * followed. reports.json keeps it with the run, so a report tried again after the person changes
 * the trigger file still goes with the settings the run started with.
 */
interface Target {
  /** The connector setting, as the trigger file gives it. */
  connector: string;
  settings: Record<string, unknown>;
  /** The names of the secrets the report call gets. */
  secrets: string[];
  /** Whether a run that waits in the queue reports queued. */
  queued: boolean;
  /** The result whose text is the link of a done report. */
  link: string;
}

/** A report still to send. */
interface Pending {
  status: ReportStatus;
  text: string;
  link?: string;
  results: Record<string, string>;
  /** How many times sending it failed. */
  tries: number;
  /** The ISO time of the next try, after a failure. */
  next?: string;
}

/** A run the part follows, as reports.json keeps it. */
interface Followed {
  run: string;
  /** The trigger's key: its project's hash and its name. */
  key: string;
  project: string;
  trigger: string;
  delivery: Delivery;
  target: Target;
  /** The seq of the last event read. */
  read: number;
  /** Whether the started report was made, and the queued one. */
  started: boolean;
  queuedSaid: boolean;
  /** The approvals open now, their text by their entry. */
  approvals: Record<string, string>;
  /** Whether the run ended: no event is read after it. */
  ended: boolean;
  /** Since when the run is interrupted, while it stays so: the ISO time of the first status check that saw it. */
  interrupted?: string;
  /** Whether the run gave its waiting report for being interrupted. */
  stalled?: boolean;
  /** The ISO time of the last status check. */
  checked?: string;
  /**
   * Whether the run's reports wait for the connector's describe to say it reports, since its
   * trigger has no `report` key. A failed ask counts as a failed try of the first report.
   */
  ask?: true;
  reports: Pending[];
}

const READ_EVERY = 3000;
const CHECK_EVERY = 60_000;
const STALLED_AFTER = 5 * 60_000;
/** The waits before each try again of a failed report. A failure after the last drops it. */
const RETRIES = [10_000, 60_000, 300_000, 900_000];

const TEXTS = {
  queued: "The run waits in the queue for a slot.",
  started: "The run started.",
  waiting: "The run waits for a person.",
  stalled: "The run stopped, and waits for sous resume.",
  done: "The run is done.",
  failed: "The run failed.",
  stopped: "The run was stopped.",
} as const;

/**
 * Where the trigger's reports go, or undefined when they go nowhere. With no `report` key, a
 * connector trigger's target is its source, which follow() marks to ask whether the connector
 * reports, and the rest's is `none`.
 */
function targetOf(trigger: Trigger): Target | undefined {
  const report = trigger.report ?? { to: trigger.source === "connector" ? "source" : "none" };
  const queued = report.queued ?? false;
  const link = report.link ?? "link";
  if (report.to === "none") return undefined;
  if (report.to === "source") {
    if (!trigger.connector) return undefined;
    return { connector: trigger.connector, settings: trigger.settings ?? {}, secrets: trigger.secrets ?? [], queued, link };
  }
  return { connector: report.to, settings: report.settings ?? {}, secrets: report.secrets ?? [], queued, link };
}

/**
 * The results of a run by their names, from the list GET /runs/<id> gives (design 8.5). A result
 * no entry saved has no value, and is left out.
 */
async function resultsOf(client: Client, run: string): Promise<Record<string, string>> {
  const results: ResultView[] = (await client.runs.get(run)).results ?? [];
  return Object.fromEntries(results.filter((result) => result.value !== undefined).map((result) => [result.name, result.value!]));
}

/** What a report call gives when the part stopped before its turn in the lane. */
const SKIPPED = Symbol("skipped");

/** Whether an error is the server saying the run does not exist. */
const isGone = (error: unknown) => error instanceof SousError && error.status === 404;

/** A sentence with each secret value replaced by ***. */
function masked(sentence: string, values: string[]): string {
  return values.filter(Boolean).reduce((text, value) => text.split(value).join("***"), sentence);
}

/**
 * The runs reports.json holds. A file that does not read is set aside as reports.json.damaged with
 * one error line in the log, and the part follows the runs after it. When the rename fails, the
 * line names its code, and the next save writes over the file.
 */
function readFollowed(store: Store, now: () => Date): Followed[] {
  try {
    const read = JSON.parse(store.reports() ?? '{ "runs": [] }') as { runs?: unknown };
    if (!Array.isArray(read.runs)) throw new Error("it has no list of runs.");
    return read.runs as Followed[];
  } catch (error) {
    let aside = "sous set it aside as reports.json.damaged";
    try {
      store.setReportsAside();
    } catch (failure) {
      const code = (failure as NodeJS.ErrnoException).code;
      aside = `sous could not set it aside as reports.json.damaged${code ? ` (${code})` : ""}, and writes over it`;
    }
    store.log({
      at: now().toISOString(),
      project: "",
      trigger: "",
      outcome: "error",
      why: `~/.sous/triggers/reports.json does not read: ${(error as Error).message} ${aside}, and sends no report of the runs it held.`,
    });
    return [];
  }
}

export interface ReportsOptions {
  client: Client;
  store: Store;
  /** The sous home, where the installed npm connectors are. */
  home: string;
  now: () => Date;
  /** Runs a connector call of a trigger, by its key, after the trigger's other calls. */
  lane: <T>(key: string, call: () => Promise<T>) => Promise<T>;
  /** The secrets of ~/.sous/secrets.env, read at each report, or why the file cannot be read. */
  secrets: () => { secrets: Record<string, string> } | { problem: string };
  /** The server's environment, which each connector program's is built from. */
  base: () => Record<string, string | undefined>;
  /** How long a describe may take, in milliseconds. Left out, DESCRIBE_LIMIT_MS. */
  describeLimitMs?: number;
}

/** The reports of a part. */
export function createReports({ client, store, home, now, lane, secrets, base, describeLimitMs = DESCRIBE_LIMIT_MS }: ReportsOptions) {
  let runs: Followed[] | undefined;
  /** The text reports.json was last written with. */
  let written: string | undefined;
  /** The job under way of each run, by its id. */
  const jobs = new Map<string, Promise<void>>();
  /** When each run's events were last read, in this process. */
  const readAt = new Map<string, number>();
  let stopped = false;
  const ask = createAsk({ store, home, now, lane, base, describeLimitMs, retries: RETRIES, stopped: () => stopped });

  /** The runs followed, read from reports.json once. */
  function followed(): Followed[] {
    runs ??= readFollowed(store, now);
    return runs;
  }

  /** Writes reports.json whole, without the ended runs that have nothing left to send, when it changed. */
  function save(): void {
    runs = followed().filter((one) => !(one.ended && one.reports.length === 0));
    const text = `${JSON.stringify({ runs }, null, 2)}\n`;
    if (text === written) return;
    store.setReports(text);
    written = text;
  }

  /** Adds a report to a run. Any report but queued has started before it, once. */
  function add(one: Followed, status: ReportStatus, text: string, more: { link?: string; results?: Record<string, string> } = {}): void {
    if (status === "queued") {
      if (one.started || one.queuedSaid || !one.target.queued) return;
      one.queuedSaid = true;
    } else if (!one.started) {
      one.started = true;
      one.reports.push({ status: "started", text: TEXTS.started, results: {}, tries: 0 });
      if (status === "started") return;
    } else if (status === "started") {
      return;
    }
    one.reports.push({ status, text, ...(more.link ? { link: more.link } : {}), results: more.results ?? {}, tries: 0 });
  }

  /** The text of a waiting report: the open approvals', or the reason the run is blocked. */
  function waitingText(one: Followed, reason: string | undefined): string {
    const approvals = Object.values(one.approvals);
    return reason ?? (approvals.length ? approvals.join(" ") : TEXTS.waiting);
  }

  /** Turns one event into the run's reports. Gives false when it must be read again later. */
  async function apply(one: Followed, event: EventView): Promise<boolean> {
    if (event.kind === "approval") one.approvals[event.entry] = event.text;
    if (event.kind === "approved") delete one.approvals[event.entry];
    if (event.kind !== "status" || event.frame !== "") return true;
    // Interrupted is no event (design 7): check() reads it from the run's status.
    const { status, reason } = event;
    one.interrupted = undefined;
    one.stalled = undefined;
    if (status === "queued") add(one, "queued", TEXTS.queued);
    else if (status === "running") add(one, "started", TEXTS.started);
    else if (status === "waiting" || status === "blocked") add(one, "waiting", waitingText(one, reason));
    else if (status === "done") {
      let results: Record<string, string>;
      try {
        results = await resultsOf(client, one.run);
      } catch (error) {
        if (!isGone(error)) return false;
        results = {};
      }
      add(one, "done", TEXTS.done, { link: results[one.target.link], results });
    } else if (status === "failed") add(one, "failed", reason ?? TEXTS.failed);
    else if (status === "stopped") add(one, "stopped", reason ?? TEXTS.stopped);
    if (status === "done" || status === "failed" || status === "stopped") one.ended = true;
    return true;
  }

  /** Reads the run's new events, at most every three seconds. */
  async function read(one: Followed): Promise<void> {
    const at = now().getTime();
    if (one.ended || at - (readAt.get(one.run) ?? -Infinity) < READ_EVERY) return;
    readAt.set(one.run, at);
    let events: EventView[];
    try {
      events = await client.runs.events(one.run, { after: one.read });
    } catch (error) {
      if (isGone(error)) one.ended = true;
      return;
    }
    for (const event of events) {
      if (!(await apply(one, event))) break;
      one.read = event.seq;
    }
  }

  /** Checks the run's status, at most once a minute, for a run that stays interrupted. */
  async function check(one: Followed): Promise<void> {
    const at = now();
    if (one.ended || (one.checked && at.getTime() - Date.parse(one.checked) < CHECK_EVERY)) return;
    one.checked = at.toISOString();
    let status: string;
    try {
      status = (await client.runs.get(one.run)).status;
    } catch (error) {
      if (isGone(error)) one.ended = true;
      return;
    }
    if (status !== "interrupted") {
      one.interrupted = undefined;
      one.stalled = undefined;
      return;
    }
    one.interrupted ??= one.checked;
    if (!one.stalled && at.getTime() - Date.parse(one.interrupted) >= STALLED_AFTER) {
      one.stalled = true;
      add(one, "waiting", TEXTS.stalled);
    }
  }

  /**
   * Sends one report through the trigger's lane. Gives the failure's sentence with the secrets
   * hidden, `undefined` once sent, or SKIPPED when the part stopped before its turn came.
   */
  async function deliver(one: Followed, report: Pending): Promise<string | undefined | typeof SKIPPED> {
    const found = connectorEntry(one.target.connector, one.project, home, one.trigger);
    if ("problem" in found) return found.problem;
    const read = secrets();
    if ("problem" in read) return read.problem;
    const all = read.secrets;
    const values = Object.fromEntries(one.target.secrets.filter((name) => all[name] !== undefined).map((name) => [name, all[name]!]));
    const request: ReportRequest = {
      settings: one.target.settings,
      ...(one.delivery.item ? { item: one.delivery.item } : {}),
      delivery: one.delivery,
      status: report.status,
      text: report.text,
      run: one.run,
      ...(report.link ? { link: report.link } : {}),
      results: report.results,
    };
    try {
      return await lane(one.key, async () => {
        if (stopped) return SKIPPED;
        await callConnector({ entry: found.entry, verb: "report", request, env: connectorEnv(base(), values), name: one.target.connector, mask: Object.values(values) });
        return undefined;
      });
    } catch (error) {
      return masked((error as Error).message, Object.values(values));
    }
  }

  /** Stops following the run, with no more report sent or made. */
  function drop(one: Followed): void {
    one.reports = [];
    one.ended = true;
    delete one.ask;
  }

  /** Sends the run's reports in order, until one waits for its next try. */
  async function send(one: Followed): Promise<void> {
    while (one.reports.length && !stopped) {
      const report = one.reports[0]!;
      if (report.next && Date.parse(report.next) > now().getTime()) return;
      if (one.ask) {
        const asked = await ask(one, report);
        if (asked === "skipped") return;
        if (asked === "send") delete one.ask;
        if (asked === "drop") drop(one);
        save();
        if (asked !== "send") return;
      }
      const failure = await deliver(one, report);
      if (failure === SKIPPED) return;
      if (failure === undefined) {
        one.reports.shift();
        save();
        continue;
      }
      report.tries += 1;
      const wait = RETRIES[report.tries - 1];
      if (wait === undefined) one.reports.shift();
      else report.next = new Date(now().getTime() + wait).toISOString();
      const after = wait === undefined ? `sous dropped the ${report.status} report after ${report.tries} tries.` : `sous tries the ${report.status} report again at ${report.next}.`;
      store.log({
        at: now().toISOString(),
        project: one.project,
        trigger: one.trigger,
        outcome: "error",
        delivery: one.delivery.id,
        ...(one.delivery.item ? { item: one.delivery.item } : {}),
        run: one.run,
        why: `${failure} ${after}`,
      });
      save();
    }
  }

  /** One run's work for a tick: read, check, save, send. */
  async function work(one: Followed): Promise<void> {
    await read(one);
    await check(one);
    save();
    await send(one);
  }

  return {
    /** Follows a run the trigger started, unless its reports go nowhere. */
    follow(place: Place, trigger: Trigger, delivery: Delivery, run: string, queued: boolean): void {
      const target = targetOf(trigger);
      if (!target || stopped) return;
      const one: Followed = {
        // With no report key, the target is the source only when its connector reports (design 3.1).
        ...(trigger.report === undefined ? { ask: true as const } : {}),
        run,
        key: triggerKey(place.hash, trigger.name),
        project: place.project,
        trigger: trigger.name,
        delivery,
        target,
        read: 0,
        started: false,
        queuedSaid: false,
        approvals: {},
        ended: false,
        reports: [],
      };
      // A run that began at once writes no running event (design 7), so its start answer is
      // what says it started.
      if (queued) add(one, "queued", TEXTS.queued);
      else add(one, "started", TEXTS.started);
      followed().push(one);
      save();
    },
    /** Starts the work of each run that has none under way, and returns at once. */
    tick(): void {
      if (stopped) return;
      for (const one of followed()) {
        if (jobs.has(one.run)) continue;
        const job = work(one)
          .catch(() => undefined)
          .finally(() => jobs.delete(one.run));
        jobs.set(one.run, job);
      }
    },
    /** Sends nothing more, and waits for the work under way. */
    async stop(): Promise<void> {
      stopped = true;
      while (jobs.size) await Promise.all(jobs.values());
    },
  };
}

/** The reports of a part. */
export type Reports = ReturnType<typeof createReports>;
