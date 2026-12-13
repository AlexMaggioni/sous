// How the kit judges what a connector program answered against its case (design 6.4). This file
// is pure: kit.ts runs the program and passes its answers here.

import { createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { BODY_METHODS } from "./cases.js";
import type { Exchange, ExpectedDelivery, ReceiveCase } from "./cases.js";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A value as compact JSON, or "none" for nothing. */
const shown = (value: unknown) => (value === undefined ? "none" : JSON.stringify(value));

/**
 * Whether an answered value matches the value expect gives. An object matches when each key
 * expect gives matches, so expect can name the fields it cares about. Anything else matches
 * when it is equal.
 */
function matches(expected: unknown, actual: unknown): boolean {
  if (isObject(expected) && isObject(actual)) return Object.entries(expected).every(([key, value]) => matches(value, actual[key]));
  return isDeepStrictEqual(expected, actual);
}

/**
 * The problems of the deliveries an answer gives against those expect lists, one sentence each.
 * The count must match, and then each delivery in order: its id, kind and item, an item expect
 * leaves out meaning none, and each other key expect gives.
 */
export function deliveryProblems(expected: ExpectedDelivery[], actual: unknown[]): string[] {
  if (expected.length !== actual.length) {
    const ids = actual.map((delivery) => JSON.stringify(isObject(delivery) ? delivery.id : undefined)).join(", ");
    const lists = `${expected.length} ${expected.length === 1 ? "delivery" : "deliveries"}`;
    return [`expect lists ${lists}, and the connector answered ${actual.length}${ids ? `, with the ids ${ids}` : ""}.`];
  }
  return expected.flatMap((want, at) => {
    const got = isObject(actual[at]) ? actual[at] : {};
    const keys = ["id", "kind", "item", ...Object.keys(want).filter((key) => !["id", "kind", "item"].includes(key))];
    return keys
      .filter((key) => !matches(want[key], got[key]))
      .map((key) => `Delivery ${at + 1}: expect gives the ${key} ${shown(want[key])}, and the connector answered ${shown(got[key])}.`);
  });
}

/**
 * Where two answers first differ, as a path and both values, such as
 * `deliveries[0].fields.now: "a" and "b"`, or undefined when they are equal.
 */
export function firstDifference(a: unknown, b: unknown, path = ""): string | undefined {
  if (isDeepStrictEqual(a, b)) return undefined;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let at = 0; at < Math.max(a.length, b.length); at += 1) {
      const found = firstDifference(a[at], b[at], `${path}[${at}]`);
      if (found) return found;
    }
  }
  if (isObject(a) && isObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const found = firstDifference(a[key], b[key], path ? `${path}.${key}` : key);
      if (found) return found;
    }
  }
  return `${path || "the answer"}: ${shown(a)} and ${shown(b)}`;
}

/** A sent body as the kit shows it: its JSON value, or its text when it is not JSON. */
function shownBody(sent: string): string {
  try {
    return JSON.stringify(JSON.parse(sent));
  } catch {
    return JSON.stringify(sent);
  }
}

/**
 * The problem of a request body against its exchange's, as the end of a sentence, or undefined
 * when it matches. A JSON body compares as values, so spaces and key order do not count. A
 * bodyText compares as text. An exchange that gives no body takes any body from a POST, PUT or
 * PATCH, and none from a request of another method.
 */
export function bodyProblem(exchange: Exchange, sent: string): string | undefined {
  const { method, body, bodyText } = exchange.request;
  if (bodyText !== undefined) return sent === bodyText ? undefined : `${JSON.stringify(sent)}, and the recording expects ${JSON.stringify(bodyText)}`;
  if (body === undefined) return sent === "" || BODY_METHODS.includes(method) ? undefined : `${shownBody(sent)}, and the recording expects none`;
  let value: unknown;
  try {
    value = JSON.parse(sent);
  } catch {
    return `${JSON.stringify(sent)}, which is not JSON, and the recording expects ${JSON.stringify(body)}`;
  }
  return isDeepStrictEqual(value, body) ? undefined : `${JSON.stringify(value)}, and the recording expects ${JSON.stringify(body)}`;
}

/** One byte of a proof changed: its last character, which stays a hex digit. */
function changeOneByte(proof: string): string {
  if (!proof) return "0";
  return `${proof.slice(0, -1)}${proof.endsWith("0") ? "1" : "0"}`;
}

/** How a receive case's proof goes: as prove makes it, with one byte changed, or left out. */
export type ProofForm = "good" | "changed" | "missing";

/**
 * The headers and query a receive case sends, with its proof filled in from prove: the HMAC of
 * the raw body in hex after the prefix, or the secret itself, in the header or query parameter
 * prove names. With "changed", one byte of the proof is changed. With "missing", that header or
 * query parameter is left out, even when the case gives one.
 */
export function withProof(kase: ReceiveCase, form: ProofForm): { headers: Record<string, string>; query: Record<string, string> } {
  const { prove } = kase;
  if (!prove) return { headers: kase.headers, query: kase.query };
  const secret = kase.secrets[prove.secret] ?? "";
  const made = prove.hmac ? `${prove.prefix}${createHmac(prove.hmac, secret).update(kase.body).digest("hex")}` : secret;
  const proof = form === "changed" ? changeOneByte(made) : made;
  const place = prove.header ? "headers" : "query";
  const name = prove.header ?? prove.query ?? "";
  const { [name]: _given, ...without } = kase[place];
  const filled = form === "missing" ? without : { ...without, [name]: proof };
  return place === "headers" ? { headers: filled, query: kase.query } : { headers: kase.headers, query: filled };
}
