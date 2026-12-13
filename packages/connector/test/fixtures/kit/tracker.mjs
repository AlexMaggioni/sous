// The tracker connector, as an author writes one with the helper, for the kit's tests. Each folder
// here is a connector folder whose connector.mjs calls defineConnector with this definition, or
// with one verb changed to break one check. This file sits outside those folders, so it takes the
// package by its name: the import resolves to the built package, which the tests build first.

import { createHmac, timingSafeEqual } from "node:crypto";
export { defineConnector } from "@sous-run/connector";

/** One event of the tracker as a delivery. */
export function delivery(event) {
  return {
    id: String(event.id),
    source: "tracker",
    kind: event.type,
    item: `tracker:${event.ticket}`,
    actor: { name: event.user, bot: false },
    at: event.at,
    ...(event.label ? { fields: { label: event.label } } : {}),
    raw: event,
  };
}

/** The tracker's events from its cursor on. Its list includes the cursor's own event. */
export async function events(settings, cursor, token) {
  const answer = await fetch(`${settings.api}/projects/${settings.project}/events?since=${cursor ?? 0}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!answer.ok) throw new Error(`The tracker answered ${answer.status} to the event list.`);
  return answer.json();
}

/** Whether the signature header holds the HMAC of the body. */
export function signed(headers, body, secret) {
  const sent = Buffer.from(headers["x-tracker-signature"] ?? "", "utf8");
  const good = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "utf8");
  return sent.length === good.length && timingSafeEqual(sent, good);
}

/** Posts the report as a comment on the ticket. */
export async function comment(settings, ticket, text, token) {
  const answer = await fetch(`${settings.api}/projects/${settings.project}/tickets/${ticket}/comments`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!answer.ok) throw new Error(`The tracker answered ${answer.status} to the comment.`);
}

export const tracker = {
  name: "tracker",
  version: "1.0.0",
  secrets: { poll: ["TRACKER_TOKEN"], receive: ["TRACKER_HOOK_SECRET"], report: ["TRACKER_TOKEN"] },

  async poll({ settings, cursor, secrets }) {
    const list = await events(settings, cursor, secrets.TRACKER_TOKEN);
    const later = list.filter((event) => event.id > Number(cursor ?? 0));
    return { deliveries: later.map(delivery), cursor: String(list.at(-1)?.id ?? cursor ?? 0) };
  },

  async receive({ headers, body, secrets }) {
    if (!signed(headers, body, secrets.TRACKER_HOOK_SECRET)) return { accept: false, why: "The signature does not match." };
    return { accept: true, deliveries: [delivery(JSON.parse(body.toString("utf8")))] };
  },

  async report({ settings, item, text, link, secrets }) {
    if (!item) return;
    await comment(settings, item.split(":")[1], link ? `${text} ${link}` : text, secrets.TRACKER_TOKEN);
  },
};
