// The stand-in's ticket service, design 6.6. A small HTTP server that keeps tickets, labels,
// comments and a list of events in a JSON file, for the proofs and the QA of triggers. It uses
// node's own modules only.
//
//   node service.mjs --state <file> [--port <n>] [--token <t>] [--webhook <url>] [--webhook-secret <s>]
//
// It listens on 127.0.0.1, on port 0 (a free one) by default, and prints one line with its
// address, such as http://127.0.0.1:52011, once it listens. The state file keeps everything, so a
// restart on the same file goes on where it stopped.
//
// With --token, every call needs `Authorization: Bearer <t>`, or it answers 401.
//
// A ticket is { id, title, body, state, labels, assignee, comments }. Its state is "open" or
// "closed". Each change adds an event { id, kind, ticket, actor, at }, with ids that grow from 1,
// `ticket` the ticket as it is after the change (without its comments), `actor` { name, bot }, and
// `at` an ISO time. A labeled or unlabeled event has `label`, a commented one `comment`, and an
// assigned one `assignee`. The kinds are opened, labeled, unlabeled, commented, assigned, closed
// and reopened. An account whose name ends with "[bot]" is a bot, as GitHub names its apps.
//
// Each call that changes a ticket takes a JSON body with `actor`, the name of who does it
// ("someone" when it is left out), and answers the ticket with its comments:
//
//   POST   /tickets                      { title, body?, labels?, actor? }  opened, answers 201
//   POST   /tickets/<id>/labels          { label, actor? }                  labeled, unless it has the label
//   DELETE /tickets/<id>/labels/<label>  { actor? }                         unlabeled, unless it lacks the label
//   POST   /tickets/<id>/comments        { text, actor? }                   commented
//   POST   /tickets/<id>/assign          { assignee, actor? }               assigned
//   POST   /tickets/<id>/close           { actor? }                         closed, unless it is closed
//   POST   /tickets/<id>/reopen          { actor? }                         reopened, unless it is open
//   GET    /tickets/<id>                                                    the ticket with its comments
//   GET    /events?after=<id>&limit=<n>                                     { events, latest }
//
// The event list gives the events with an id above `after` (default 0), oldest first, at most
// `limit` of them (default 50, at most 100, 0 for none). `latest` is the id of the newest event,
// or 0 when there is none. A wrong call answers { error } with a status of 400, 401 or 404.
//
// With --webhook, each event is also posted there as JSON before the call answers, with the
// header `x-standin-event: <kind>` and `x-standin-signature: sha256=<hex>`, the HMAC-SHA256 of the
// raw body keyed by --webhook-secret. A webhook that fails is written on stderr.

import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { parseArgs } from "node:util";

const { values: options } = parseArgs({
  options: {
    state: { type: "string" },
    port: { type: "string", default: "0" },
    token: { type: "string" },
    webhook: { type: "string" },
    "webhook-secret": { type: "string" },
  },
});
if (!options.state) fail("Give the state file with --state <file>.");
if (options.webhook && !options["webhook-secret"]) fail("Give --webhook-secret with --webhook, to sign the webhooks.");

/** Writes a sentence on stderr and exits with 2. */
function fail(sentence) {
  process.stderr.write(`${sentence}\n`);
  process.exit(2);
}

const state = existsSync(options.state)
  ? JSON.parse(readFileSync(options.state, "utf8"))
  : { nextTicket: 1, nextEvent: 1, tickets: [], events: [] };

/** Writes the state file through a temporary file, so a crash never leaves half of it. */
function save() {
  const temporary = `${options.state}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temporary, options.state);
}

/** An error that answers with its status. */
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const actorOf = (body) => {
  const name = typeof body.actor === "string" && body.actor ? body.actor : "someone";
  return { name, bot: name.endsWith("[bot]") };
};

const withoutComments = ({ comments, ...ticket }) => ({ ...ticket, labels: [...ticket.labels] });

/** Adds an event for a change of a ticket, saves, and posts the webhook. */
async function record(kind, ticket, body, extra = {}) {
  const event = {
    id: state.nextEvent++,
    kind,
    ticket: withoutComments(ticket),
    actor: actorOf(body),
    at: new Date().toISOString(),
    ...extra,
  };
  state.events.push(event);
  save();
  if (options.webhook) await postWebhook(event);
}

/** Posts one event to the webhook address, signed. */
async function postWebhook(event) {
  const raw = JSON.stringify(event);
  const signature = createHmac("sha256", options["webhook-secret"]).update(raw).digest("hex");
  try {
    const answer = await fetch(options.webhook, {
      method: "POST",
      headers: { "content-type": "application/json", "x-standin-event": event.kind, "x-standin-signature": `sha256=${signature}` },
      body: raw,
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) process.stderr.write(`The webhook answered ${answer.status} to event ${event.id}.\n`);
  } catch (error) {
    process.stderr.write(`The webhook of event ${event.id} failed: ${error.message}\n`);
  }
}

/** The ticket of an id, or a 404. */
function ticketOf(id) {
  const ticket = state.tickets.find((one) => String(one.id) === id);
  if (!ticket) throw new Refusal(404, `There is no ticket ${id}.`);
  return ticket;
}

/** A field of the body that must be text that is not empty. */
function text(body, key) {
  if (typeof body[key] !== "string" || !body[key]) throw new Refusal(400, `Give ${key} as text.`);
  return body[key];
}

/** The answer to one call, as a status and a JSON value. */
async function answer(method, path, query, body) {
  const parts = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (method === "GET" && parts.length === 1 && parts[0] === "events") return [200, events(query)];
  if (parts[0] !== "tickets") throw new Refusal(404, `There is no call ${method} ${path}.`);
  if (method === "POST" && parts.length === 1) {
    const ticket = {
      id: state.nextTicket++,
      title: text(body, "title"),
      body: typeof body.body === "string" ? body.body : "",
      state: "open",
      labels: Array.isArray(body.labels) ? body.labels.map(String) : [],
      assignee: null,
      comments: [],
    };
    state.tickets.push(ticket);
    await record("opened", ticket, body);
    return [201, ticket];
  }
  const ticket = ticketOf(parts[1] ?? "");
  const change = `${method} ${parts.slice(2, 3).join("/")}`;
  if (method === "GET" && parts.length === 2) return [200, ticket];
  if (change === "POST labels" && parts.length === 3) {
    const label = text(body, "label");
    if (!ticket.labels.includes(label)) {
      ticket.labels.push(label);
      await record("labeled", ticket, body, { label });
    }
  } else if (change === "DELETE labels" && parts.length === 4) {
    const label = parts[3];
    if (ticket.labels.includes(label)) {
      ticket.labels = ticket.labels.filter((one) => one !== label);
      await record("unlabeled", ticket, body, { label });
    }
  } else if (change === "POST comments" && parts.length === 3) {
    const comment = { text: text(body, "text"), actor: actorOf(body), at: new Date().toISOString() };
    ticket.comments.push(comment);
    await record("commented", ticket, body, { comment: comment.text });
  } else if (change === "POST assign" && parts.length === 3) {
    ticket.assignee = text(body, "assignee");
    await record("assigned", ticket, body, { assignee: ticket.assignee });
  } else if ((change === "POST close" || change === "POST reopen") && parts.length === 3) {
    const closing = change === "POST close";
    if (ticket.state !== (closing ? "closed" : "open")) {
      ticket.state = closing ? "closed" : "open";
      await record(closing ? "closed" : "reopened", ticket, body);
    }
  } else {
    throw new Refusal(404, `There is no call ${method} ${path}.`);
  }
  return [200, ticket];
}

/** A page of the events after an id, oldest first. */
function events(query) {
  const after = Number(query.get("after") ?? 0);
  const limit = Math.min(Number(query.get("limit") ?? 50), 100);
  if (!Number.isInteger(after) || !Number.isInteger(limit) || after < 0 || limit < 0) {
    throw new Refusal(400, "Give after and limit as whole numbers of 0 or more.");
  }
  return {
    events: state.events.filter((event) => event.id > after).slice(0, limit),
    latest: state.events.at(-1)?.id ?? 0,
  };
}

/** The request's body as JSON, or {} when it has none. */
async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    const body = JSON.parse(raw);
    if (typeof body === "object" && body !== null && !Array.isArray(body)) return body;
  } catch {
    // Answered below.
  }
  throw new Refusal(400, "The body must be a JSON object.");
}

/** Whether two texts are equal, compared in a time that does not depend on where they differ. */
function sameText(given, expected) {
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Calls are answered one at a time, so two changes never interleave in the state. */
let queue = Promise.resolve();

const server = createServer((request, response) => {
  queue = queue.then(async () => {
    let status = 200;
    let json;
    try {
      if (options.token && !sameText(request.headers.authorization ?? "", `Bearer ${options.token}`)) {
        throw new Refusal(401, "Give the service's token as Authorization: Bearer <token>.");
      }
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      [status, json] = await answer(request.method ?? "GET", url.pathname, url.searchParams, await readBody(request));
    } catch (error) {
      status = error instanceof Refusal ? error.status : 500;
      json = { error: error.message };
    }
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
  });
});

server.listen(Number(options.port), "127.0.0.1", () => {
  process.stdout.write(`http://127.0.0.1:${server.address().port}\n`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
