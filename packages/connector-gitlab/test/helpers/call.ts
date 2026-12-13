// Calls the connector's verbs as the helper would, against the stand-in of replay.ts, and checks
// each answer with the protocol's own checks.

import assert from "node:assert/strict";
import { checkAnswer, type Delivery, type PollAnswer, type ReceiveAnswer, type ReportRequest } from "@sous-run/connector";
import { connector } from "../../src/index.js";
import { replay, type Exchange, type Seen } from "./replay.js";

/** Runs poll against exchanges, and gives its answer, checked, and the requests it made. */
export async function poll(
  exchanges: Exchange[],
  settings: Record<string, unknown>,
  cursor: string | null,
  secrets: Record<string, string> = { GITLAB_TOKEN: "test-token" },
): Promise<{ answer: PollAnswer; seen: Seen[] }> {
  const stand = await replay(exchanges);
  try {
    const answer = await connector.poll!({ settings: { ...settings, api: stand.api }, cursor, secrets });
    assert.deepEqual(checkAnswer("poll", answer), []);
    return { answer, seen: stand.seen };
  } finally {
    await stand.close();
  }
}

/** Runs receive on a body and headers, and gives its answer, checked. */
export async function receive(
  body: unknown,
  headers: Record<string, string>,
  settings: Record<string, unknown> = {},
  secret = "test-secret",
): Promise<ReceiveAnswer> {
  const raw = Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
  const answer = await connector.receive!({ settings, headers, query: {}, body: raw, secrets: { GITLAB_WEBHOOK_SECRET: secret } });
  assert.deepEqual(checkAnswer("receive", answer), []);
  return answer;
}

/** Runs report against exchanges, and gives the requests it made. */
export async function report(
  exchanges: Exchange[],
  request: Omit<ReportRequest, "settings">,
  settings: Record<string, unknown> = {},
): Promise<Seen[]> {
  const stand = await replay(exchanges);
  try {
    await connector.report!({ ...request, settings: { ...settings, api: stand.api }, secrets: { GITLAB_TOKEN: "test-token" } });
    return stand.seen;
  } finally {
    await stand.close();
  }
}

/** The deliveries of an accepted receive answer. */
export function accepted(answer: ReceiveAnswer): Delivery[] {
  assert.equal(answer.accept, true, JSON.stringify(answer));
  return (answer as { deliveries: Delivery[] }).deliveries;
}

/** The id, kind and item of each delivery, as a recording's expect gives them. */
export const brief = (deliveries: Delivery[]) => deliveries.map(({ id, kind, item }) => ({ id, kind, item }));
