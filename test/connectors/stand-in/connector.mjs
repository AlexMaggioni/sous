// The stand-in connector, design 6.6. It speaks the ticket service of service.mjs, whose address
// is settings.api: it polls the service's events, receives its signed webhooks, and reports by
// posting a comment. It is plain JavaScript, so node runs it as it is.

import { createHmac, timingSafeEqual } from "node:crypto";
import { defineConnector } from "@sous-run/connector";

/** The service's events a poll reads per page, and the pages a poll reads at most. */
const PAGE = 100;
const PAGES = 10;

/** The service's address, from the settings. */
function apiOf(settings) {
  if (typeof settings.api !== "string" || !settings.api) throw new Error("Give the stand-in service's address as settings.api.");
  return settings.api.replace(/\/+$/, "");
}

/** Calls the service with its token and gives the JSON answer. */
async function call(settings, token, method, path, body) {
  const answer = await fetch(`${apiOf(settings)}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new Error(`The stand-in service answered ${answer.status} to ${method} ${path}: ${json.error ?? "no reason given"}.`);
  return json;
}

/** One event of the service as a delivery of design 4.1. */
function delivery(event, settings) {
  const { ticket } = event;
  const fields = { state: ticket.state };
  if (event.label !== undefined) fields.label = event.label;
  if (event.comment !== undefined) fields.comment = event.comment;
  if (event.assignee !== undefined) fields.assignee = event.assignee;
  const api = typeof settings.api === "string" && settings.api ? apiOf(settings) : undefined;
  const body = event.comment ?? ticket.body;
  return {
    id: String(event.id),
    source: "stand-in",
    kind: event.kind,
    item: `stand-in:${ticket.id}`,
    actor: { name: event.actor.name, bot: event.actor.bot === true },
    title: ticket.title,
    ...(body ? { body } : {}),
    ...(api ? { link: `${api}/tickets/${ticket.id}` } : {}),
    at: event.at,
    labels: ticket.labels,
    fields,
    raw: event,
  };
}

defineConnector({
  name: "stand-in",
  version: "1.0.0",
  // Each verb gets only the secrets it reads (design choice 37).
  secrets: { poll: ["STAND_IN_TOKEN"], receive: ["STAND_IN_WEBHOOK_SECRET"], report: ["STAND_IN_TOKEN"] },

  async poll({ settings, cursor, secrets }) {
    const token = secrets.STAND_IN_TOKEN;
    if (cursor === null) {
      // The first poll only sets the cursor, at the newest event (design 6.1).
      const { latest } = await call(settings, token, "GET", "/events?after=0&limit=0");
      return { deliveries: [], cursor: String(latest) };
    }
    if (!/^\d+$/.test(cursor)) throw new Error(`The cursor "${cursor}" is not an event id of the stand-in service.`);
    const deliveries = [];
    let after = Number(cursor);
    for (let page = 0; page < PAGES; page += 1) {
      const { events } = await call(settings, token, "GET", `/events?after=${after}&limit=${PAGE}`);
      for (const event of events) deliveries.push(delivery(event, settings));
      if (events.length) after = events.at(-1).id;
      if (events.length < PAGE) break;
    }
    return { deliveries, cursor: String(after) };
  },

  async receive({ settings, headers, body, secrets }) {
    const sent = Buffer.from(headers["x-standin-signature"] ?? "", "utf8");
    const good = Buffer.from(`sha256=${createHmac("sha256", secrets.STAND_IN_WEBHOOK_SECRET).update(body).digest("hex")}`, "utf8");
    if (sent.length !== good.length || !timingSafeEqual(sent, good)) {
      return { accept: false, why: "The x-standin-signature header does not match the body and the webhook secret." };
    }
    return { accept: true, deliveries: [delivery(JSON.parse(body.toString("utf8")), settings)] };
  },

  async report({ settings, item, text, link, secrets }) {
    const match = /^stand-in:(\d+)$/.exec(item ?? "");
    if (!match) throw new Error(`The report has no stand-in ticket to comment on: its item is ${JSON.stringify(item ?? null)}.`);
    const comment = link ? `${text}\n\n${link}` : text;
    await call(settings, secrets.STAND_IN_TOKEN, "POST", `/tickets/${match[1]}/comments`, { text: comment, actor: "sous[bot]" });
  },
});
