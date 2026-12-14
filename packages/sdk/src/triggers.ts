// The calls of the triggers part (triggers design 10), under /api/v1/triggers. The triggers part
// answers them, and the client calls them, so the cli and sous mcp only call the client. A
// delivery here is the shape of @sous-run/connector's Delivery, as JSON. The sdk imports nothing
// of ours, so it names that shape only as an object with an id.

import type { ShownStatus } from "./contract.js";

/** A delivery as JSON, in the shape of design 4.1. */
export interface DeliveryJson {
  id: string;
  [key: string]: unknown;
}

/** Where a trigger's deliveries come from. `unknown` for a trigger whose file names no source. */
export type TriggerSource = "clock" | "webhook" | "connector" | "unknown";

/**
 * What happened to a delivery (design 4.4), or another line of the log: `error` for a failed
 * poll, receive or report, `baseline` for a trigger's first poll, `problem` for a trigger file
 * that does not read.
 */
export type TriggerOutcome =
  | "refused"
  | "bot"
  | "duplicate"
  | "filtered"
  | "busy"
  | "failed"
  | "started"
  | "queued"
  | "error"
  | "baseline"
  | "problem";

/** A line of the delivery log, ~/.sous/triggers/log.jsonl. The answer of POST /triggers/fire. */
export interface TriggerLogLine {
  /** When it happened, as an ISO time. */
  at: string;
  /** The project folder, its real path. A line about the whole part, such as a damaged reports.json, has it empty. */
  project: string;
  /** The trigger's name. A line about the whole part has it empty. */
  trigger: string;
  outcome: TriggerOutcome;
  /** The delivery's id. A problem line has none. */
  delivery?: string;
  /** The delivery's work item. */
  item?: string;
  /** The delivery's title. */
  title?: string;
  /** The run the delivery made. */
  run?: string;
  /** Why, in a sentence: the server's sentence for `failed`, the failing path for `filtered`. */
  why?: string;
}

/** The query of GET /triggers. Its answer is TriggerRow[]. */
export interface TriggersQuery {
  /** The project folder. */
  project: string;
}

/** A trigger of a project's .sous/triggers.yaml, as GET /triggers gives it. */
export interface TriggerRow {
  name: string;
  source: TriggerSource;
  /** True when the trigger is turned on on this machine. */
  on: boolean;
  /** The workflow it starts, as the file names it. */
  workflow?: string;
  /** For a clock trigger, its cron line. */
  clock?: string;
  /** For a trigger that takes webhooks, a webhook or a connector trigger without poll, the full address its sender posts to: the server's, then /hooks/<project>/<trigger>. */
  address?: string;
  /** For a clock trigger that is on and reads, the next minute it fires, as an ISO time. */
  next?: string;
  /** The problems of the trigger file, in sentences. A trigger whose file has a problem does not fire. */
  problem?: string;
  /** The trigger's last line in the delivery log. */
  last?: TriggerLogLine;
}

/** The body of POST /triggers/on and POST /triggers/off. Its answer is TriggersSwitched. */
export interface TriggersSwitch {
  /** The project folder. */
  project: string;
  /** The triggers' names. */
  names?: string[];
  /** True for every trigger of the project's file, or, for off, every trigger of the project that is on. */
  all?: boolean;
}

/** The answer of POST /triggers/on and POST /triggers/off: the names it turned on or off. */
export interface TriggersSwitched {
  names: string[];
}

/** The body of POST /triggers/test and POST /triggers/fire. */
export interface TriggerTestRequest {
  /** The project folder. */
  project: string;
  /** The trigger's name. */
  name: string;
  /**
   * The id of a saved delivery, or a delivery given whole. Left out, a tick of the minute now for a
   * clock trigger, else the trigger's latest saved delivery.
   */
  delivery?: string | DeliveryJson;
}

/** The answer of POST /triggers/test: what the delivery would do. It starts and writes nothing. */
export interface TriggerTest {
  /**
   * `bot`, `filtered` or `busy` when a check stops it, else `started`: it would ask for a run. A
   * test skips the duplicate check, as a fire takes the delivery under a fresh id.
   */
  outcome: TriggerOutcome;
  /** Why a check stops it. */
  why?: string;
  /** The delivery it took. */
  delivery: DeliveryJson;
  /** The workflow it would start. */
  workflow: string;
  /** The inputs, filled from the templates. */
  inputs: Record<string, string>;
  /** The remote the run would start from. */
  remote: string;
  /** The branch, or none for the remote's default branch. */
  branch?: string;
  /** The run's title. */
  title: string;
  /** Each path a template named that the delivery lacks, in the order the templates name them. */
  empty: string[];
}

/** The query of GET /triggers/log. Its answer is TriggerLogView[], newest last. */
export interface TriggerLogQuery {
  /** Only the lines of this project folder. */
  project?: string;
  /** Only the lines of the trigger of this name. */
  trigger?: string;
  /** The most lines, the newest ones. Left out, 50. The part gives 500 at most. */
  limit?: number;
}

/** A line of the delivery log, with the status now of the run it made, or `gone` for a run that no longer exists. */
export interface TriggerLogView extends TriggerLogLine {
  status?: ShownStatus | "gone";
}

/** The body of POST /triggers/check-connector. Its answer is ConnectorReport. */
export interface ConnectorCheckRequest {
  /** The connector folder, as an absolute path. */
  path: string;
}

/**
 * The report of the conformance kit (design 6.4), as runKit of @sous-run/connector/kit answers
 * it. The sdk imports nothing of ours, so it declares the same shape again, and a test of the
 * triggers package checks that the two agree.
 */
export interface ConnectorReport {
  /** True when nothing failed. */
  ok: boolean;
  /** The seven checks, in order. */
  checks: ConnectorCheck[];
  /** The cases, in the order of their file names. */
  cases: ConnectorCase[];
  /** Every failure, once each, as a sentence that starts with its case's file and its checks. */
  failures: string[];
}

/** One of the kit's seven checks. Skipped when the connector lacks the verb the check is about. */
export interface ConnectorCheck {
  /** Its number, 1 to 7. */
  check: number;
  /** The rule it checks, as a sentence. */
  rule: string;
  status: "passed" | "failed" | "skipped";
  /** Each failure of the check, or why it was skipped. Empty when it passed. */
  sentences: string[];
}

/** One case of the connector's recordings. */
export interface ConnectorCase {
  /** The case's file name, such as `01-poll-first.json`. */
  file: string;
  /** The verb the case names, or "" when it names none. */
  verb: string;
  status: "passed" | "failed";
  /** Each failure of the case. Empty when it passed. */
  sentences: string[];
}
