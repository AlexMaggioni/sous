// The protocol between sous and a connector program, design section 6.1. sous runs
// `node <entry> <verb>`, writes the request as JSON on stdin, and reads one JSON answer on stdout.
// This file holds the types of each verb's request and answer, and the checks both sides share.
// It is pure: it reads no file, process or environment.

/** The verbs a connector program answers, in the order describe lists them. */
export const VERBS = ["describe", "poll", "receive", "report"] as const;
export type Verb = (typeof VERBS)[number];

/** The kinds every first-party connector gives where its service has them (design 6.5). */
export const KINDS = ["opened", "labeled", "unlabeled", "commented", "assigned", "closed", "reopened", "updated"] as const;
export type Kind = (typeof KINDS)[number];

/** The statuses a report carries (design section 7). */
export const REPORT_STATUSES = ["queued", "started", "waiting", "done", "failed", "stopped"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/** One thing a source hands sous (design 4.1). */
export interface Delivery {
  /** Unique within the trigger, and stable across polls. */
  id: string;
  /** "clock", "webhook", or the connector's name. */
  source: string;
  /** "tick", "webhook", or a kind such as "labeled". */
  kind: string;
  /** The work item, such as "github:owner/repo#12". */
  item?: string;
  actor?: { name: string; bot: boolean };
  title?: string;
  body?: string;
  link?: string;
  /** The ISO time the source gives. */
  at: string;
  labels?: string[];
  fields?: Record<string, string | number | boolean | null>;
  /** The source's own payload. */
  raw: unknown;
}

/** A trigger's settings for its connector, as the trigger file gives them. */
export type Settings = Record<string, unknown>;

export type DescribeRequest = Record<string, never>;
export interface DescribeAnswer {
  name: string;
  version: string;
  /** The verbs the connector defines, other than describe. */
  verbs: Exclude<Verb, "describe">[];
  /** The names of the secrets it reads from its environment. */
  secrets: string[];
}

export interface PollRequest {
  settings: Settings;
  /** The cursor of the poll before, or null for a trigger's first poll. */
  cursor: string | null;
}
export interface PollAnswer {
  deliveries: Delivery[];
  cursor: string;
}

export interface ReceiveRequest {
  settings: Settings;
  /** The webhook request's headers, with lower-case names. */
  headers: Record<string, string>;
  /** The raw body, in base64. */
  body64: string;
}
export type ReceiveAnswer = { accept: true; deliveries: Delivery[] } | { accept: false; why: string };

export interface ReportRequest {
  settings: Settings;
  /** The work item the run is about, when it has one. */
  item?: string;
  /** The delivery that started the run. */
  delivery: Delivery;
  status: ReportStatus;
  /** The sentence the report says. */
  text: string;
  /** The run's id. */
  run: string;
  /** The link a finished run gives, when it has one. */
  link?: string;
  /** The run's named results. */
  results: Record<string, string>;
}
export interface ReportAnswer {
  ok: true;
}

/** What a program that fails writes, with an exit code other than 0. */
export interface ErrorAnswer {
  error: string;
}

/** The request of each verb. */
export interface Requests {
  describe: DescribeRequest;
  poll: PollRequest;
  receive: ReceiveRequest;
  report: ReportRequest;
}

/** The answer of each verb. */
export interface Answers {
  describe: DescribeAnswer;
  poll: PollAnswer;
  receive: ReceiveAnswer;
  report: ReportAnswer;
}

/**
 * The problems with a delivery's shape, as plain sentences, or an empty list for a good one.
 * Each key of 4.1 is checked: id, source and kind are text that is not empty, at is an ISO time,
 * raw is present, and each key left out may be absent but never of another type. A key 4.1 lacks
 * is a problem too, so a misspelled key does not pass unseen.
 */
export function checkDelivery(value: unknown): string[] {
  void value;
  throw new Error("checkDelivery is not built yet.");
}

/**
 * The problems with a verb's answer, as plain sentences, or an empty list for a good one. Each
 * delivery of a poll or receive answer is checked with checkDelivery, and its problems start with
 * the delivery's place in the list. A key the verb's answer lacks is a problem.
 */
export function checkAnswer(verb: string, value: unknown): string[] {
  void verb;
  void value;
  throw new Error("checkAnswer is not built yet.");
}
