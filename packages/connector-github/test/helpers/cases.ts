// Reads the recordings of the connector and runs a case through the definition, against the
// replay server, as the conformance kit does with the program.

import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PollAnswer, ReceiveAnswer, ReportRequest } from "@sous-run/connector";
import { connector } from "../../src/index.js";
import { replay, type Exchange, type Seen } from "./replay.js";

const folder = fileURLToPath(new URL("../../recordings/", import.meta.url));

/** A case of the recordings, as design 6.4 writes it. */
export interface Case {
  verb: "poll" | "receive" | "report";
  settings: Record<string, unknown>;
  secrets: Record<string, string>;
  cursor?: string | null | { from: string };
  exchanges?: Exchange[];
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  bodyText?: string;
  prove?: { secret: string; header?: string; hmac?: "sha256" | "sha1"; prefix?: string; query?: string };
  request?: Omit<ReportRequest, "settings">;
  expect?: Record<string, unknown>;
}

/** The file names of the recordings, in order. */
export const caseNames = (): string[] => readdirSync(folder).filter((name) => name.endsWith(".json")).sort();

/** One case of the recordings, by its file name. */
export const readCase = (name: string): Case => JSON.parse(readFileSync(`${folder}${name}`, "utf8")) as Case;

/** The raw body of a receive case, as the sender sends it. */
export const rawBody = (one: Case): Buffer => Buffer.from(one.bodyText ?? JSON.stringify(one.body), "utf8");

/** The headers of a receive case, with its proof put where `prove` says. */
export function provenHeaders(one: Case): Record<string, string> {
  const headers = { ...one.headers };
  const prove = one.prove;
  if (prove?.header) {
    const secret = one.secrets[prove.secret];
    headers[prove.header] = prove.hmac ? `${prove.prefix ?? ""}${createHmac(prove.hmac, secret).update(rawBody(one)).digest("hex")}` : secret;
  }
  return headers;
}

/** Runs a poll case, after the case its cursor comes from, and gives its answer and requests. */
export async function runPoll(one: Case): Promise<{ answer: PollAnswer; seen: Seen[] }> {
  const cursor = one.cursor && typeof one.cursor === "object" ? (await runPoll(readCase(one.cursor.from))).answer.cursor : (one.cursor ?? null);
  const server = await replay(one.exchanges ?? []);
  try {
    const answer = await connector.poll({ settings: { ...one.settings, api: server.api }, cursor, secrets: one.secrets });
    return { answer, seen: server.seen };
  } finally {
    await server.close();
  }
}

/** Runs a receive case with its proof. */
export async function runReceive(one: Case): Promise<ReceiveAnswer> {
  return connector.receive({ settings: one.settings, headers: provenHeaders(one), query: one.query ?? {}, body: rawBody(one), secrets: one.secrets });
}

/** Runs a report case and gives the requests it made. */
export async function runReport(one: Case): Promise<Seen[]> {
  const server = await replay(one.exchanges ?? []);
  try {
    await connector.report({ ...(one.request as Omit<ReportRequest, "settings">), settings: { ...one.settings, api: server.api }, secrets: one.secrets });
    return server.seen;
  } finally {
    await server.close();
  }
}
