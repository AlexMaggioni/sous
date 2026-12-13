// The generic webhook (triggers design 4.2): the proof a sender gives, by bearer, token or
// signature, compared in constant time, and the delivery `map` fills from the request's headers
// and its parsed body. Pure: the secrets and the time come as arguments.

import type { Delivery } from "@sous-run/connector";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Trigger } from "./file.js";
import { fill } from "./template.js";

/** A webhook's request, as the server hands it to the part. */
export interface HookCall {
  method: string;
  path: string[];
  query: URLSearchParams;
  /** The headers, by lower-case names. */
  headers: Record<string, string>;
  /** The raw body. */
  body: Buffer;
}

/** How a webhook trigger's sender proves itself. */
export type Proof = NonNullable<Trigger["webhook"]>;

/**
 * Whether `given` equals `wanted`, in a time that does not depend on where they differ. Text of
 * another length fails, after a compare of the same length, so the time says nothing of the bytes.
 */
export function same(given: string, wanted: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(wanted);
  if (a.length !== b.length) {
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * The problem of the request's proof, in a sentence, or undefined when it proves its sender. The
 * sentence may name a secret, never its value. A secret that `secrets` lacks, or holds empty, fails.
 */
export function proofProblem(proof: Proof, call: HookCall, secrets: Record<string, string>): string | undefined {
  const [method, name] = proof.bearer !== undefined ? ["bearer", proof.bearer] : proof.token !== undefined ? ["token", proof.token] : ["signature", proof.signature!];
  const value = secrets[name];
  if (!value) return `The webhook's ${method} names the secret ${name}, which ~/.sous/secrets.env does not hold.`;
  if (method === "bearer") {
    return same(call.headers.authorization ?? "", `Bearer ${value}`) ? undefined : `The authorization header is not the bearer of the secret ${name}.`;
  }
  if (method === "token") return same(call.query.get("token") ?? "", value) ? undefined : `The token in the address is not the secret ${name}.`;
  const header = proof.header ?? "X-Signature-256";
  const given = call.headers[header.toLowerCase()];
  if (given === undefined) return `The request has no ${header} header, which holds its signature.`;
  const wanted = `${proof.prefix ?? "sha256="}${createHmac("sha256", value).update(call.body).digest("hex")}`;
  return same(given, wanted) ? undefined : `The ${header} header is not the signature of the body by the secret ${name}.`;
}

/** The labels of `map`'s text: a JSON list, or a comma list. Empty labels are dropped. */
function labelsOf(text: string): string[] {
  if (text.trimStart().startsWith("[")) {
    try {
      const list = JSON.parse(text) as unknown;
      if (Array.isArray(list)) return list.map((label) => (typeof label === "string" ? label : JSON.stringify(label))).filter(Boolean);
    } catch {
      // Not a JSON list: a comma list.
    }
  }
  return text
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
}

/**
 * The delivery of a request whose body parsed as `raw`, which came at `at`. Each key of the
 * trigger's `map` is a template over `headers` and `raw`. Empty text falls back (choice 21): `id` to
 * the X-Delivery-Id header, else the SHA-256 of the body; `kind` to `webhook`; `at` to the time the
 * request came, as it does for text that is not a time; and any other key to none. `actor.bot` is
 * true when its text is `true`.
 */
export function webhookDelivery(trigger: Trigger, call: HookCall, raw: unknown, at: Date): Delivery {
  const map = trigger.map ?? {};
  const scope = { headers: call.headers, raw };
  const text = (key: string) => (map[key] === undefined ? "" : fill(map[key], scope).text);
  const id = text("id") || call.headers["x-delivery-id"] || createHash("sha256").update(call.body).digest("hex");
  const delivery: Delivery = { id, source: "webhook", kind: text("kind") || "webhook", at: at.toISOString(), raw };
  const item = text("item");
  if (item) delivery.item = item;
  const name = text("actor.name");
  const bot = text("actor.bot") === "true";
  if (name || bot) delivery.actor = { name, bot };
  for (const key of ["title", "body", "link"] as const) {
    const value = text(key);
    if (value) delivery[key] = value;
  }
  const when = Date.parse(text("at"));
  if (!Number.isNaN(when)) delivery.at = new Date(when).toISOString();
  const labels = labelsOf(text("labels"));
  if (labels.length) delivery.labels = labels;
  const fields: Record<string, string> = {};
  for (const key of Object.keys(map)) {
    if (!key.startsWith("fields.")) continue;
    const value = text(key);
    if (value) fields[key.slice("fields.".length)] = value;
  }
  if (Object.keys(fields).length) delivery.fields = fields;
  return delivery;
}
