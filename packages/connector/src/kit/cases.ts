// Reads one case of a connector's recordings, design 6.4. A case is a JSON file that names its
// verb. This file is pure: kit/folder.ts reads the files, and this one checks each text.

import { REPORT_STATUSES, checkDelivery } from "../protocol.js";
import type { Settings } from "../protocol.js";

/** A request the program should make, and the answer the replay server gives it. */
export interface Exchange {
  request: { method: string; path: string; body?: unknown; bodyText?: string };
  response: { status: number; headers: Record<string, string>; body?: unknown; bodyText?: string };
}

/** A delivery as a case expects it: id and kind, and any other key of a delivery to compare. */
export interface ExpectedDelivery {
  id: string;
  kind: string;
  item?: string;
  [key: string]: unknown;
}

/** How a receive case's sender proves itself: a secret of the case, in one place. */
export interface Prove {
  secret: string;
  /** The header that holds the proof, with a lower-case name. */
  header?: string;
  /** The query parameter that holds the secret. */
  query?: string;
  /** With header: the HMAC of the raw body, in hex, keyed by the secret. */
  hmac?: "sha256" | "sha1";
  /** With hmac: the text before the hex. */
  prefix: string;
}

interface Common {
  file: string;
  settings: Settings;
  secrets: Record<string, string>;
  /** The requests the program makes, in any order. A receive case has none. */
  exchanges: Exchange[];
}

export interface PollCase extends Common {
  verb: "poll";
  cursor: string | null | { from: string };
  expect: { deliveries: ExpectedDelivery[]; cursor?: string };
}

export interface ReceiveCase extends Common {
  verb: "receive";
  /** The webhook's headers, with lower-case names. */
  headers: Record<string, string>;
  query: Record<string, string>;
  /** The raw body, as text. */
  body: string;
  prove?: Prove;
  expect: { accept: boolean; deliveries?: ExpectedDelivery[] };
}

export interface ReportCase extends Common {
  verb: "report";
  /** The report request of design 6.1, without settings. */
  request: Record<string, unknown>;
}

export type Case = PollCase | ReceiveCase | ReportCase;

/** What readCase answers: the case when it is valid, its verb when it names one, its problems. */
export interface ReadCase {
  kase?: Case;
  verb: string;
  problems: string[];
}

const CASE_VERBS = ["poll", "receive", "report"] as const;

const KEYS: Record<Case["verb"], string[]> = {
  poll: ["verb", "settings", "secrets", "cursor", "exchanges", "expect"],
  receive: ["verb", "settings", "secrets", "headers", "query", "body", "bodyText", "prove", "expect"],
  report: ["verb", "settings", "secrets", "request", "exchanges"],
};

/** The keys a delivery has, design 4.1, which an expected delivery may give. */
const DELIVERY_KEYS = ["id", "source", "kind", "item", "actor", "title", "body", "link", "at", "labels", "fields", "raw"];

/** The methods whose request carries a body, design 6.4 check 7. A request of any other method sends none. */
export const BODY_METHODS = ["POST", "PUT", "PATCH"];

const REPORT_KEYS = ["item", "delivery", "status", "text", "run", "link", "results"];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === "string";

const isTextObject = (value: unknown): value is Record<string, string> => isObject(value) && Object.values(value).every(isText);

/** Collects a case's problems, each naming its key. */
class Problems {
  readonly list: string[] = [];
  add(sentence: string): void {
    this.list.push(sentence);
  }
  /** A problem for each key of value that is not in keys. */
  unknown(value: Record<string, unknown>, keys: string[], what: (key: string) => string): void {
    for (const key of Object.keys(value)) if (!keys.includes(key)) this.add(what(key));
  }
}

/**
 * Reads a case from its file's text. A case that is not valid answers no case and a problem for
 * each key that is wrong, each naming the key, such as `The key "exchanges" must be a list of
 * exchanges.` Settings and secrets default to `{}`, a poll's cursor to null, a receive case's
 * headers and query to `{}`, and exchanges to `[]`. Header names become lower-case. A `from`
 * cursor is checked against the other cases by fromProblem.
 */
export function readCase(file: string, text: string): ReadCase {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { verb: "", problems: [`The file is not JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  if (!isObject(value)) return { verb: "", problems: ["The file must hold one JSON object, a case."] };
  const verb = value.verb;
  if (!(CASE_VERBS as readonly unknown[]).includes(verb)) return { verb: "", problems: ['The key "verb" must be poll, receive or report.'] };
  const problems = new Problems();
  const named = verb as Case["verb"];
  problems.unknown(value, KEYS[named], (key) => `The key "${key}" is not part of a ${named} case.`);
  const settings = value.settings ?? {};
  if (!isObject(settings)) problems.add('The key "settings" must be an object.');
  const secrets = value.secrets ?? {};
  if (!isTextObject(secrets)) problems.add('The key "secrets" must be an object of texts, one for each secret.');
  const common = { file, settings: settings as Settings, secrets: secrets as Record<string, string> };
  const kase =
    named === "poll" ? readPoll(value, common, problems) : named === "receive" ? readReceive(value, common, problems) : readReport(value, common, problems);
  return problems.list.length ? { verb: named, problems: problems.list } : { kase, verb: named, problems: [] };
}

type CommonPart = Omit<Common, "exchanges">;

function readPoll(value: Record<string, unknown>, common: CommonPart, problems: Problems): PollCase {
  const cursor = value.cursor ?? null;
  const from = isObject(cursor) && Object.keys(cursor).length === 1 && isText(cursor.from);
  if (cursor !== null && !isText(cursor) && !from) {
    problems.add('The key "cursor" must be null, a text, or { "from": "<file name of an earlier case>" }.');
  }
  const exchanges = readExchanges(value.exchanges, "poll", problems);
  const expect = value.expect;
  let expected: PollCase["expect"] = { deliveries: [] };
  if (!isObject(expect)) problems.add('The key "expect" must be an object with deliveries, and cursor when you want it checked.');
  else {
    problems.unknown(expect, ["deliveries", "cursor"], (key) => `The key "expect.${key}" is not part of a poll case's expect.`);
    if (expect.cursor !== undefined && !isText(expect.cursor)) problems.add('The key "expect.cursor" must be text.');
    expected = { deliveries: readExpected(expect.deliveries, problems), ...(isText(expect.cursor) ? { cursor: expect.cursor } : {}) };
  }
  return { ...common, verb: "poll", cursor: cursor as PollCase["cursor"], exchanges, expect: expected };
}

function readReceive(value: Record<string, unknown>, common: CommonPart, problems: Problems): ReceiveCase {
  const headers = value.headers ?? {};
  if (!isTextObject(headers)) problems.add('The key "headers" must be an object of texts.');
  const query = value.query ?? {};
  if (!isTextObject(query)) problems.add('The key "query" must be an object of texts, one for each parameter of the address.');
  let body = "";
  if ((value.body === undefined) === (value.bodyText === undefined)) problems.add('A receive case gives its body in "body", as JSON, or in "bodyText", as text. Give one.');
  else if (value.bodyText !== undefined && !isText(value.bodyText)) problems.add('The key "bodyText" must be text.');
  else body = value.bodyText !== undefined ? (value.bodyText as string) : JSON.stringify(value.body);
  const prove = value.prove === undefined ? undefined : readProve(value.prove, common.secrets, problems);
  const expect = value.expect;
  let expected: ReceiveCase["expect"] = { accept: false };
  if (!isObject(expect) || typeof expect.accept !== "boolean") problems.add('The key "expect" must be an object with accept, true or false.');
  else {
    problems.unknown(expect, ["accept", "deliveries"], (key) => `The key "expect.${key}" is not part of a receive case's expect.`);
    if (expect.accept) expected = { accept: true, deliveries: readExpected(expect.deliveries, problems) };
    else if (expect.deliveries !== undefined) problems.add('The key "expect.deliveries" goes only with accept true.');
  }
  return {
    ...common,
    verb: "receive",
    headers: lowerCase(isTextObject(headers) ? headers : {}),
    query: isTextObject(query) ? query : {},
    body,
    ...(prove ? { prove } : {}),
    exchanges: [],
    expect: expected,
  };
}

function readReport(value: Record<string, unknown>, common: CommonPart, problems: Problems): ReportCase {
  const request = value.request;
  const exchanges = readExchanges(value.exchanges, "report", problems);
  if (!isObject(request)) {
    problems.add('The key "request" must be an object: the report request, without settings.');
    return { ...common, verb: "report", request: {}, exchanges };
  }
  problems.unknown(request, REPORT_KEYS, (key) => `The key "request.${key}" is not part of a report request. The case's settings go in "settings".`);
  const delivery = checkDelivery(request.delivery);
  if (delivery.length) problems.add(`The key "request.delivery" must be a delivery. ${delivery.join(" ")}`);
  if (!(REPORT_STATUSES as readonly unknown[]).includes(request.status)) problems.add(`The key "request.status" must be one of ${REPORT_STATUSES.join(", ")}.`);
  if (!isText(request.text)) problems.add('The key "request.text" must be text.');
  if (!isText(request.run) || !request.run) problems.add('The key "request.run" must be a run\'s id.');
  for (const key of ["item", "link"]) if (request[key] !== undefined && !isText(request[key])) problems.add(`The key "request.${key}" must be text.`);
  if (request.results !== undefined && !isTextObject(request.results)) problems.add('The key "request.results" must be an object of texts.');
  return { ...common, verb: "report", request: { results: {}, ...request }, exchanges };
}

/**
 * The exchanges of a case, checked. Every case with exchanges reads them here, so the body rule of
 * design 6.4 check 7 holds for each verb: an exchange that is a POST, PUT or PATCH gives its body.
 */
function readExchanges(value: unknown, verb: Case["verb"], problems: Problems): Exchange[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.add('The key "exchanges" must be a list of exchanges.');
    return [];
  }
  const exchanges = value.map((exchange, at) => readExchange(exchange, `exchanges[${at}]`, problems));
  exchanges.forEach(({ request: sent }, at) => {
    if (BODY_METHODS.includes(sent.method) && sent.body === undefined && sent.bodyText === undefined) {
      problems.add(`The key "exchanges[${at}].request.body" is missing. A ${verb} case gives the body of each POST, PUT or PATCH.`);
    }
  });
  return exchanges;
}

function readExchange(value: unknown, key: string, problems: Problems): Exchange {
  const fallback: Exchange = { request: { method: "", path: "" }, response: { status: 200, headers: {} } };
  if (!isObject(value) || !isObject(value.request) || !isObject(value.response)) {
    problems.add(`The key "${key}" must be an object with request and response.`);
    return fallback;
  }
  problems.unknown(value, ["request", "response"], (name) => `The key "${key}.${name}" is not part of an exchange.`);
  const { request, response } = value;
  problems.unknown(request, ["method", "path", "body", "bodyText"], (name) => `The key "${key}.request.${name}" is not part of an exchange's request.`);
  problems.unknown(response, ["status", "headers", "body", "bodyText"], (name) => `The key "${key}.response.${name}" is not part of an exchange's response.`);
  if (!isText(request.method) || !request.method) problems.add(`The key "${key}.request.method" must be text, such as GET.`);
  if (!isText(request.path) || !request.path.startsWith("/")) problems.add(`The key "${key}.request.path" must be text that starts with "/", with its query.`);
  const status = response.status ?? 200;
  if (!Number.isInteger(status) || (status as number) < 100 || (status as number) > 599) {
    problems.add(`The key "${key}.response.status" must be an HTTP status, from 100 to 599.`);
  }
  const headers = response.headers ?? {};
  if (!isTextObject(headers)) problems.add(`The key "${key}.response.headers" must be an object of texts.`);
  for (const [part, holder] of [["request", request], ["response", response]] as const) {
    if (holder.body !== undefined && holder.bodyText !== undefined) problems.add(`The key "${key}.${part}" gives body and bodyText. Give one.`);
    if (holder.bodyText !== undefined && !isText(holder.bodyText)) problems.add(`The key "${key}.${part}.bodyText" must be text.`);
  }
  return {
    request: {
      method: isText(request.method) ? request.method.toUpperCase() : "",
      path: isText(request.path) ? request.path : "",
      ...(request.body !== undefined ? { body: request.body } : {}),
      ...(isText(request.bodyText) ? { bodyText: request.bodyText } : {}),
    },
    response: {
      status: status as number,
      headers: isTextObject(headers) ? headers : {},
      ...(response.body !== undefined ? { body: response.body } : {}),
      ...(isText(response.bodyText) ? { bodyText: response.bodyText } : {}),
    },
  };
}

/** The deliveries an expect lists, checked. */
function readExpected(value: unknown, problems: Problems): ExpectedDelivery[] {
  if (!Array.isArray(value)) {
    problems.add('The key "expect.deliveries" must be a list of deliveries, each with its id and kind.');
    return [];
  }
  return value.map((delivery, at) => {
    const key = `expect.deliveries[${at}]`;
    if (!isObject(delivery)) {
      problems.add(`The key "${key}" must be an object with an id and a kind.`);
      return { id: "", kind: "" };
    }
    problems.unknown(delivery, DELIVERY_KEYS, (name) => `The key "${key}.${name}" is not a key of a delivery.`);
    for (const name of ["id", "kind"]) if (!isText(delivery[name])) problems.add(`The key "${key}.${name}" must be text.`);
    if (delivery.item !== undefined && !isText(delivery.item)) problems.add(`The key "${key}.item" must be text.`);
    return delivery as ExpectedDelivery;
  });
}

function readProve(value: unknown, secrets: Record<string, unknown>, problems: Problems): Prove | undefined {
  if (!isObject(value)) {
    problems.add('The key "prove" must be an object that names a secret and one place.');
    return undefined;
  }
  problems.unknown(value, ["secret", "header", "query", "hmac", "prefix"], (key) => `The key "prove.${key}" is not part of prove.`);
  if (!isText(value.secret) || !isText(secrets[value.secret])) problems.add('The key "prove.secret" must name a secret of the case\'s secrets.');
  if ((value.header === undefined) === (value.query === undefined)) problems.add('The key "prove" must give "header" or "query", one of them.');
  for (const key of ["header", "query", "prefix"]) if (value[key] !== undefined && (!isText(value[key]) || (key !== "prefix" && !value[key]))) problems.add(`The key "prove.${key}" must be text.`);
  if (value.hmac !== undefined && value.hmac !== "sha256" && value.hmac !== "sha1") problems.add('The key "prove.hmac" must be sha256 or sha1.');
  if (value.hmac !== undefined && value.header === undefined) problems.add('The key "prove.hmac" goes only with "header".');
  if (value.prefix !== undefined && value.hmac === undefined) problems.add('The key "prove.prefix" goes only with "hmac".');
  return {
    secret: String(value.secret),
    ...(isText(value.header) ? { header: value.header.toLowerCase() } : {}),
    ...(isText(value.query) ? { query: value.query } : {}),
    ...(value.hmac === "sha256" || value.hmac === "sha1" ? { hmac: value.hmac } : {}),
    prefix: isText(value.prefix) ? value.prefix : "",
  };
}

/** The headers with lower-case names. */
function lowerCase(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
}

/**
 * The problem of a poll case whose cursor is `{ from }`, or undefined when it names an earlier
 * poll case that is valid. `earlier` holds the valid cases before it, by file name.
 */
export function fromProblem(kase: Case, earlier: Map<string, Case>): string | undefined {
  if (kase.verb !== "poll" || !isObject(kase.cursor)) return undefined;
  const from = kase.cursor.from;
  if (earlier.get(from)?.verb === "poll") return undefined;
  return `The key "cursor.from" names ${from}, which is not an earlier poll case of the recordings.`;
}
