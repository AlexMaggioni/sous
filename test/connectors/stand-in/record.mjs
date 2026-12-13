// Records the stand-in's cases for the conformance kit (design 6.4) from its own ticket service.
// It starts service.mjs on a temporary state file, with a token and a webhook to a catcher of its
// own, makes a change of every kind, and writes into recordings/ what the service answered and
// sent: three poll cases, a receive case for each kind of webhook and one with a wrong signature,
// and a report case. Run it again after the service or the connector changes, then check the
// cases with `sous connector check test/connectors/stand-in`.
//
//   node test/connectors/stand-in/record.mjs
//
// It uses node's own modules only, and makes the same requests the connector makes, so the kit
// proves the connector sends them.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const RECORDINGS = join(HERE, "recordings");
const TOKEN = "test-token";
const WEBHOOK_SECRET = "test-webhook-secret";

/** Catches the service's webhooks, each with its headers and raw body. */
function catcher() {
  const caught = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      caught.push({ headers: request.headers, body: Buffer.concat(chunks).toString("utf8") });
      response.writeHead(204).end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/hook`, caught, server }));
  });
}

/** Starts the service and resolves with its address and the child once it listens. */
function startService(args) {
  const child = spawn(process.execPath, [join(HERE, "service.mjs"), ...args], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.includes("\n")) resolve({ url: out.split("\n")[0].trim(), child });
    });
    child.once("exit", (code) => reject(new Error(`The service exited with ${code} before it listened.`)));
  });
}

/** Calls the service with the token, and gives the request and the response as an exchange. */
async function exchange(service, method, path, body) {
  const answer = await fetch(`${service.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await answer.json();
  if (!answer.ok) throw new Error(`The service answered ${answer.status} to ${method} ${path}: ${json.error}`);
  return {
    request: { method, path, ...(body === undefined ? {} : { body }) },
    response: { status: answer.status, headers: { "content-type": "application/json" }, body: json },
  };
}

/** An event of the service as the delivery a case expects of it, without the link, which holds the kit's port. */
function expected(event) {
  const fields = { state: event.ticket.state };
  for (const key of ["label", "comment", "assignee"]) if (event[key] !== undefined) fields[key] = event[key];
  const body = event.comment ?? event.ticket.body;
  return {
    id: String(event.id),
    kind: event.kind,
    item: `stand-in:${event.ticket.id}`,
    actor: { name: event.actor.name, bot: event.actor.bot },
    title: event.ticket.title,
    ...(body ? { body } : {}),
    at: event.at,
    labels: event.ticket.labels,
    fields,
  };
}

/** Writes a case into recordings/ as JSON. */
function write(name, kase) {
  writeFileSync(join(RECORDINGS, name), `${JSON.stringify(kase, null, 2)}\n`);
  process.stdout.write(`${name}\n`);
}

const folder = mkdtempSync(join(tmpdir(), "stand-in-record-"));
const hooks = await catcher();
const service = await startService(["--state", join(folder, "state.json"), "--token", TOKEN, "--webhook", hooks.url, "--webhook-secret", WEBHOOK_SECRET]);
try {
  mkdirSync(RECORDINGS, { recursive: true });
  for (const name of readdirSync(RECORDINGS)) if (name.endsWith(".json")) rmSync(join(RECORDINGS, name));
  const pollSecrets = { STAND_IN_TOKEN: TOKEN };

  // Before the first poll: one ticket, opened by a person.
  await exchange(service, "POST", "/tickets", { title: "Fix the login", body: "The login page fails on Safari.", actor: "alice" });
  const baseline = await exchange(service, "GET", "/events?after=0&limit=0");
  const first = String(baseline.response.body.latest);
  write("01-poll-baseline.json", { verb: "poll", settings: {}, secrets: pollSecrets, cursor: null, exchanges: [baseline], expect: { deliveries: [], cursor: first } });

  // A change of every kind, and a ticket a bot opens.
  await exchange(service, "POST", "/tickets/1/labels", { label: "agent", actor: "alice" });
  await exchange(service, "DELETE", "/tickets/1/labels/agent", { actor: "alice" });
  await exchange(service, "POST", "/tickets/1/comments", { text: "Please look at this one.", actor: "bob" });
  await exchange(service, "POST", "/tickets/1/assign", { assignee: "carol", actor: "bob" });
  await exchange(service, "POST", "/tickets/1/close", { actor: "carol" });
  await exchange(service, "POST", "/tickets/1/reopen", { actor: "alice" });
  await exchange(service, "POST", "/tickets", { title: "Bump the deps", labels: ["chore"], actor: "deps[bot]" });
  const kinds = await exchange(service, "GET", `/events?after=${first}&limit=100`);
  const seen = kinds.response.body.events;
  const second = String(seen.at(-1).id);
  write("02-poll-kinds.json", {
    verb: "poll",
    settings: {},
    secrets: pollSecrets,
    cursor: { from: "01-poll-baseline.json" },
    exchanges: [kinds],
    expect: { deliveries: seen.map(expected), cursor: second },
  });

  // After a restart, the poll goes on from the cursor and gives only the newer change.
  await exchange(service, "POST", "/tickets/2/labels", { label: "agent", actor: "alice" });
  const restart = await exchange(service, "GET", `/events?after=${second}&limit=100`);
  const later = restart.response.body.events;
  write("03-poll-restart.json", {
    verb: "poll",
    settings: {},
    secrets: pollSecrets,
    cursor: { from: "02-poll-kinds.json" },
    exchanges: [restart],
    expect: { deliveries: later.map(expected), cursor: String(later.at(-1).id) },
  });

  // Each webhook the service sent, as a receive case. The kit signs the body with prove.
  const prove = { secret: "STAND_IN_WEBHOOK_SECRET", header: "x-standin-signature", hmac: "sha256", prefix: "sha256=" };
  const receiveSecrets = { STAND_IN_WEBHOOK_SECRET: WEBHOOK_SECRET };
  hooks.caught.forEach((hook, at) => {
    const event = JSON.parse(hook.body);
    write(`${10 + at}-receive-${event.kind}${event.actor.bot ? "-bot" : ""}.json`, {
      verb: "receive",
      settings: {},
      secrets: receiveSecrets,
      headers: { "content-type": "application/json", "x-standin-event": hook.headers["x-standin-event"] },
      query: {},
      bodyText: hook.body,
      prove,
      expect: { accept: true, deliveries: [expected(event)] },
    });
  });

  // A webhook whose signature does not match its body is refused.
  const [hook] = hooks.caught;
  write(`${10 + hooks.caught.length}-receive-wrong-signature.json`, {
    verb: "receive",
    settings: {},
    secrets: receiveSecrets,
    headers: { "content-type": "application/json", "x-standin-event": hook.headers["x-standin-event"], "x-standin-signature": `sha256=${"0".repeat(64)}` },
    query: {},
    bodyText: hook.body,
    expect: { accept: false },
  });

  // A report comments on the delivery's ticket, with the run's link under its text.
  const comment = await exchange(service, "POST", "/tickets/1/comments", { text: "The run finished.\n\nhttp://127.0.0.1:4318/runs/r-20270104-0001", actor: "sous[bot]" });
  write("30-report-comment.json", {
    verb: "report",
    settings: {},
    secrets: pollSecrets,
    request: {
      item: "stand-in:1",
      delivery: { id: String(seen[0].id), source: "stand-in", kind: "labeled", item: "stand-in:1", at: seen[0].at, raw: null },
      status: "done",
      text: "The run finished.",
      run: "r-20270104-0001",
      link: "http://127.0.0.1:4318/runs/r-20270104-0001",
      results: {},
    },
    exchanges: [comment],
  });
} finally {
  service.child.kill("SIGTERM");
  hooks.server.close();
  rmSync(folder, { recursive: true, force: true });
}
