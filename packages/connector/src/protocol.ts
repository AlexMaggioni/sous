// The protocol between sous and a connector program, design section 6.1. sous runs
// `node <entry> <verb>`, writes the request as JSON on stdin, and reads one JSON answer on stdout.
// This file holds the types of each verb's request and answer, and the checks both sides share.
// It is pure: it reads no file, process or environment.

/** The verbs a connector program answers, in the order describe lists them. */
export const VERBS = ["describe", "poll", "receive", "report"] as const;
export type Verb = (typeof VERBS)[number];

/** The kinds every first-party connector gives where its service has them (design 6.5). */
export const KINDS = ["opened", "labeled", "unlabeled", "commented", "assigned", "unassigned", "closed", "reopened", "updated"] as const;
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
  /** The webhook address's query parameters, as texts. */
  query: Record<string, string>;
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

/** The keys of a delivery, in the order of 4.1. */
const DELIVERY_KEYS = ["id", "source", "kind", "item", "actor", "title", "body", "link", "at", "labels", "fields", "raw"];

/** An ISO time with a date, a time and a zone, such as 2026-12-13T10:00:00Z. */
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === "string";

const isFilledText = (value: unknown): value is string => isText(value) && value !== "";

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);

/** Whether text is an ISO time of a day that exists, such as no 31 February. */
function isIsoTime(value: unknown): boolean {
  const match = isText(value) ? ISO_TIME.exec(value) : null;
  if (!match) return false;
  const [, year, month, day, hour, minute] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && hour < 24 && minute < 60 && !Number.isNaN(Date.parse(value as string));
}

/** The keys of an object that are not in the list, as one sentence each. */
function extraKeys(value: Record<string, unknown>, keys: string[], what: string): string[] {
  return Object.keys(value)
    .filter((key) => !keys.includes(key))
    .map((key) => `${what} has the key "${key}", which the protocol does not know.`);
}

/**
 * The problems with a delivery's shape, as plain sentences, or an empty list for a good one.
 * Each key of 4.1 is checked: id, source and kind are text that is not empty, at is an ISO time,
 * raw is present, and each key left out may be absent but never of another type. A key 4.1 lacks
 * is a problem too, so a misspelled key does not pass unseen.
 */
export function checkDelivery(value: unknown): string[] {
  if (!isObject(value)) return ["A delivery must be a JSON object."];
  const problems: string[] = [];
  const has = (key: string) => value[key] !== undefined;
  for (const key of ["id", "source", "kind"]) {
    if (!isFilledText(value[key])) problems.push(`The delivery's ${key} must be text that is not empty.`);
  }
  if (has("item") && !isText(value.item)) problems.push("The delivery's item, when it has one, must be text.");
  if (has("actor")) {
    const actor = value.actor;
    if (!isObject(actor) || !isText(actor.name) || typeof actor.bot !== "boolean") {
      problems.push("The delivery's actor, when it has one, must be an object with a name, as text, and bot, true or false.");
    }
    if (isObject(actor)) problems.push(...extraKeys(actor, ["name", "bot"], "The delivery's actor"));
  }
  for (const key of ["title", "body", "link"]) {
    if (has(key) && !isText(value[key])) problems.push(`The delivery's ${key}, when it has one, must be text.`);
  }
  if (!isIsoTime(value.at)) {
    problems.push(`The delivery's at must be an ISO time with its zone, such as 2026-12-13T10:00:00Z, not ${JSON.stringify(value.at) ?? "nothing"}.`);
  }
  if (has("labels") && !isTextList(value.labels)) problems.push("The delivery's labels, when it has them, must be a list of text.");
  if (has("fields")) {
    const fields = value.fields;
    if (!isObject(fields)) problems.push("The delivery's fields, when it has them, must be an object.");
    else {
      for (const [name, field] of Object.entries(fields)) {
        if (field !== null && !["string", "number", "boolean"].includes(typeof field)) {
          problems.push(`The delivery's field "${name}" must be text, a number, true, false or null.`);
        }
      }
    }
  }
  if (!has("raw")) problems.push("The delivery's raw must hold the source's own payload. Give null when there is none.");
  problems.push(...extraKeys(value, DELIVERY_KEYS, "The delivery"));
  return problems;
}

/**
 * The problems of each delivery of a list, each after the delivery's place, counted from 1. Two
 * deliveries of one answer never share an id, since an id is unique within a trigger.
 */
function checkDeliveries(value: unknown): string[] {
  if (!Array.isArray(value)) return ["The answer's deliveries must be a list."];
  const first = new Map<string, number>();
  return value.flatMap((delivery, at) => {
    const problems = checkDelivery(delivery).map((problem) => `Delivery ${at + 1}: ${problem[0].toLowerCase()}${problem.slice(1)}`);
    const id = isObject(delivery) && isFilledText(delivery.id) ? delivery.id : undefined;
    if (id === undefined) return problems;
    const before = first.get(id);
    if (before === undefined) first.set(id, at + 1);
    else problems.push(`Delivery ${at + 1}: the id ${JSON.stringify(id)} is the id of delivery ${before} too. Each delivery of an answer has its own id.`);
    return problems;
  });
}

/** The verbs a connector may define, other than describe, which the helper answers. */
const DEFINED_VERBS: string[] = VERBS.filter((verb) => verb !== "describe");

const ANSWER_CHECKS: Record<Verb, (answer: Record<string, unknown>) => string[]> = {
  describe(answer) {
    const problems: string[] = [];
    for (const key of ["name", "version"]) if (!isFilledText(answer[key])) problems.push(`The answer's ${key} must be text that is not empty.`);
    if (!isTextList(answer.verbs) || answer.verbs.some((verb) => !DEFINED_VERBS.includes(verb))) {
      problems.push(`The answer's verbs must be a list of ${DEFINED_VERBS.join(", ")}.`);
    }
    if (!isTextList(answer.secrets)) problems.push("The answer's secrets must be a list of names.");
    return [...problems, ...extraKeys(answer, ["name", "version", "verbs", "secrets"], "The answer")];
  },
  poll(answer) {
    const problems = checkDeliveries(answer.deliveries);
    if (!isText(answer.cursor)) problems.push("The answer's cursor must be text, which the next poll gets back.");
    return [...problems, ...extraKeys(answer, ["deliveries", "cursor"], "The answer")];
  },
  receive(answer) {
    if (answer.accept === true) return [...checkDeliveries(answer.deliveries), ...extraKeys(answer, ["accept", "deliveries"], "The answer")];
    if (answer.accept === false) {
      const problems = isFilledText(answer.why) ? [] : ["The answer's why must say, as text, why the request is refused."];
      return [...problems, ...extraKeys(answer, ["accept", "why"], "The answer")];
    }
    return ["The answer's accept must be true, with deliveries, or false, with why."];
  },
  report(answer) {
    const problems = answer.ok === true ? [] : ["The answer must be { \"ok\": true }."];
    return [...problems, ...extraKeys(answer, ["ok"], "The answer")];
  },
};

/**
 * The problems with a verb's answer, as plain sentences, or an empty list for a good one. Each
 * delivery of a poll or receive answer is checked with checkDelivery, and its problems start with
 * the delivery's place in the list. A key the verb's answer lacks is a problem.
 */
export function checkAnswer(verb: string, value: unknown): string[] {
  if (!(VERBS as readonly string[]).includes(verb)) return [`"${verb}" is not a verb of the protocol. The verbs are ${VERBS.join(", ")}.`];
  if (!isObject(value)) return [`The answer to ${verb} must be a JSON object.`];
  return ANSWER_CHECKS[verb as Verb](value);
}
