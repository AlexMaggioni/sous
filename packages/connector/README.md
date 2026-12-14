# @sous-run/connector

A connector is a small Node.js program that speaks one service for sous triggers. It polls the
service for new events, reads the service's webhooks, and posts a report when a run moves. This
package has the protocol's types and `defineConnector`, which turns one file into such a program.

```sh
npm install @sous-run/connector
```

## The protocol

sous runs `node <entry> <verb>` once per call, writes the request as JSON on stdin, and reads one
JSON answer on stdout. It kills a call after 60 seconds, or a `describe` that the doctor or the
reports ask after 10 seconds. The program's environment holds `PATH`, `HOME`, `TMPDIR`, `LANG` and
the trigger's secrets, nothing else.

| Verb | Request | Answer |
|---|---|---|
| `describe` | `{}` | `{ name, version, verbs, secrets }` |
| `poll` | `{ settings, cursor }` | `{ deliveries, cursor }` |
| `receive` | `{ settings, headers, query, body64 }` | `{ accept: true, deliveries }` or `{ accept: false, why }` |
| `report` | `{ settings, item, delivery, status, text, run, link, results }` | `{ ok: true }` |

A call that fails writes `{ "error": "<sentence>" }` and exits with code 1.

`settings` are the trigger's settings for the connector. `cursor` is the text the poll before gave
back, or `null` on a trigger's first poll. sous keeps it, so a connector holds no state. A receive
request has the webhook's headers with lower-case names, its address's query parameters as texts,
and its raw body in base64. A report's `status` is `queued`, `started`, `waiting`, `done`, `failed`
or `stopped`.

A delivery is one event, in the same shape for every source:

| Key | Type | What it holds |
|---|---|---|
| `id` | text | Unique within the trigger, and the same each time the event is seen. |
| `source` | text | The connector's name. |
| `kind` | text | `opened`, `labeled`, `unlabeled`, `commented`, `assigned`, `unassigned`, `closed`, `reopened`, `updated`, or a kind of the service's own. |
| `item` | text, optional | The work item, such as `github:acme/app#12`. |
| `actor` | `{ name, bot }`, optional | Who did it, and whether it is a bot. |
| `title`, `body`, `link` | text, optional | The item's title, the event's text and its address. |
| `at` | text | The ISO time the service gives, with its zone. |
| `labels` | list of text, optional | The item's labels. |
| `fields` | object, optional | Text, numbers, true, false or null: `label`, `comment`, `assignee`, `state`. |
| `raw` | any | The service's own payload, or `null`. |

## An example

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { defineConnector, type Delivery } from "@sous-run/connector";

interface Event {
  id: number;
  type: string;
  ticket: number;
  title: string;
  label?: string;
  text?: string;
  user: { login: string; type: string };
  created_at: string;
}

/** The mark the report puts in its comments. The tracker hides HTML comments in Markdown. */
const MARK = "<!-- sous -->";

/**
 * One event of the service as a delivery. Its actor is a bot when the tracker flags the account
 * as one, when it is a comment the report wrote, or when it is the account `settings.self` names.
 */
function delivery(event: Event, self: unknown): Delivery {
  const bot = event.user.type === "bot" || event.user.login === self || Boolean(event.text?.includes(MARK));
  return {
    id: String(event.id),
    source: "tracker",
    kind: event.type,
    item: `tracker:${event.ticket}`,
    actor: { name: event.user.login, bot },
    title: event.title,
    at: event.created_at,
    ...(event.label ? { fields: { label: event.label } } : {}),
    raw: event,
  };
}

defineConnector({
  name: "tracker",
  version: "1.0.0",
  secrets: { poll: ["TRACKER_TOKEN"], receive: ["TRACKER_HOOK_SECRET"], report: ["TRACKER_TOKEN"] },

  async poll({ settings, cursor, secrets }) {
    const headers = { authorization: `Bearer ${secrets.TRACKER_TOKEN}` };
    const answer = await fetch(`${settings.api}/events?after=${cursor ?? 0}`, { headers });
    if (!answer.ok) throw new Error(`The tracker answered ${answer.status} to the event list.`);
    const events = (await answer.json()) as Event[];
    return {
      deliveries: events.map((event) => delivery(event, settings.self)),
      cursor: String(events.at(-1)?.id ?? cursor ?? 0),
    };
  },

  async receive({ settings, headers, body, secrets }) {
    const sent = Buffer.from(headers["x-tracker-signature"] ?? "", "utf8");
    const good = Buffer.from(createHmac("sha256", secrets.TRACKER_HOOK_SECRET).update(body).digest("hex"), "utf8");
    if (sent.length !== good.length || !timingSafeEqual(sent, good)) return { accept: false, why: "The signature does not match." };
    return { accept: true, deliveries: [delivery(JSON.parse(body.toString("utf8")) as Event, settings.self)] };
  },

  async report({ settings, item, text, link, secrets }) {
    if (!item) return;
    const answer = await fetch(`${settings.api}/tickets/${item.split(":")[1]}/comments`, {
      method: "POST",
      headers: { authorization: `Bearer ${secrets.TRACKER_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ text: `${link ? `${text} ${link}` : text}\n\n${MARK}` }),
    });
    if (!answer.ok) throw new Error(`The tracker answered ${answer.status} to the comment.`);
  },
});
```

Point the folder's `package.json` at the file with `"sousConnector": "dist/tracker.js"`. Try a
verb by hand:

```sh
echo '{"settings":{"api":"http://127.0.0.1:8080"},"cursor":null}' | TRACKER_TOKEN=... node dist/tracker.js poll
```

`secrets` is a list of names that every verb needs, or a map from a verb to its names. The tracker
above polls and reports with a token and checks its webhooks with a hook secret. A trigger that
only polls then gives it the token alone.

A service that proves itself in the webhook's address, as Jira does, is checked from `query`:

```ts
import { timingSafeEqual } from "node:crypto";
import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "desk",
  version: "1.0.0",
  secrets: { receive: ["DESK_HOOK_SECRET"] },

  async receive({ query, body, secrets }) {
    const sent = Buffer.from(query.secret ?? "", "utf8");
    const good = Buffer.from(secrets.DESK_HOOK_SECRET, "utf8");
    if (sent.length !== good.length || !timingSafeEqual(sent, good)) return { accept: false, why: "The address's secret does not match." };
    const event = JSON.parse(body.toString("utf8")) as { id: string; type: string; at: string };
    return { accept: true, deliveries: [{ id: event.id, source: "desk", kind: event.type, at: event.at, raw: event }] };
  },
});
```

The helper answers `describe` from the definition, with the verbs it defines and each secret name
once. It gives each secret of the verb it runs from the environment, and a secret missing there is
an error that names it. A `secrets` map with a key other than `poll`, `receive` or `report`, or one
for a verb the connector lacks, is an error at every verb. The helper checks each delivery's shape
and refuses a wrong one with a sentence. A thrown error becomes the error answer, and so does an
error thrown later from a timer. An error thrown after the answer was written goes to stderr with
its stack, and the exit code stays the answer's. A verb that never settles answers an error that
says so. Every method of `console` writes to stderr, so stdout holds the answer alone.

`checkDelivery(value)` and `checkAnswer(verb, value)` give the problems with a delivery or an
answer as sentences, and an empty list for a good one.

## The conformance kit

`@sous-run/connector/kit` runs a connector against its recorded cases, with no network, and
reports seven checks. Put it in the connector's own tests:

```ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runKit } from "@sous-run/connector/kit";

test("the connector passes the conformance kit", async () => {
  const report = await runKit({ folder: fileURLToPath(new URL("..", import.meta.url)) });
  assert.deepEqual(report.failures, []);
});
```

`runKit({ folder, recordings, timeoutMs })` reads `folder/package.json` for its `sousConnector`
entry, and the cases in `recordings`, `folder/recordings` by default. It runs the program with
`runConnector`, the function sous runs it with. Each call has `timeoutMs`, 60 seconds by default.
The call kills the program's process group when the time runs out or the program writes more than
8 MB on stdout. A call ends soon after the program exits, even while a child it left behind holds
its output open. It answers
`{ ok, checks, cases, failures }`. Each check and each case is `passed` or `failed` with its
sentences, and a check about a verb the connector lacks is `skipped`. `failures` lists every
failure once, and starts each with its case's file and checks, such as
`01-poll-first.json, check 4: expect gives the cursor "9", and the connector answered "2".` A
missing folder, entry or recordings folder is a failure too. The kit never throws for the
connector's fault.

### Recordings

Each case is one JSON file. The kit runs the cases in the order of their file names. A case that
is not valid fails with its file and the key that is wrong, and the others still run.

```json
{
  "verb": "poll",
  "settings": { "self": "sous-bot" },
  "secrets": { "TRACKER_TOKEN": "test-token" },
  "cursor": null,
  "exchanges": [
    {
      "request": { "method": "GET", "path": "/events?after=0" },
      "response": {
        "status": 200,
        "body": [{
          "id": 1, "type": "opened", "ticket": 3, "title": "Fix the login page",
          "user": { "login": "ana", "type": "user" }, "created_at": "2026-12-13T10:00:00Z"
        }]
      }
    }
  ],
  "expect": { "deliveries": [{ "id": "1", "kind": "opened", "item": "tracker:3" }], "cursor": "1" }
}
```

- Every case has `verb`, and may have `settings` and `secrets`. The secrets are the program's
  environment, with `PATH`, `HOME`, `TMPDIR` and `LANG`. Each must be a secret `describe` lists.
- `exchanges` are the requests the program makes. The kit serves them on 127.0.0.1 and sets
  `settings.api` to that address, over any value the case gives. Each request gets the first unused
  exchange with the same method and path, its query included. A request the case lacks gets a 599
  and fails the case, and so does an exchange no request used. A `request.body` is compared as JSON
  values, and a `request.bodyText` as text. Every POST, PUT or PATCH exchange, in a case of any
  verb, gives `body` or `bodyText`. A request of another method whose exchange gives no body must
  send none. A response gives `status`, `headers`, and `body` as JSON or `bodyText` as text. It
  carries no `Date` header unless `headers` gives one, so a case does not depend on the clock.
- A poll case has `cursor`: `null`, a text, or `{ "from": "01-poll-first.json" }`, the cursor an
  earlier poll case answered. Its `expect` has `deliveries`, and `cursor` when you want it checked.
- A receive case has `headers`, `query`, and `body` as JSON or `bodyText` as the raw text. Its
  `expect` has `accept`, and `deliveries` when it is true. `prove` tells the kit how to sign the
  request with a secret of the case: `{ "secret": "TRACKER_HOOK_SECRET", "header":
  "x-tracker-signature", "hmac": "sha256" }` puts the HMAC of the raw body in hex, after `prefix`
  when the case gives one, `hmac` can be `sha1`, `{ "secret": "...", "header": "x-token" }` puts the
  secret itself in the header, and `{ "secret": "...", "query": "token" }` in the query.
- A report case has `request`, the report request without `settings`, and the `exchanges` the
  report makes, each POST, PUT or PATCH with the body the report sends.
- An expected delivery gives `id` and `kind`, and `item` unless the delivery has none. Any other
  key it gives must match too. An object such as `fields` matches when each key it gives matches.

### The checks

1. `describe` answers, and lists every verb the recordings use and every secret a case gives.
2. Each delivery has the protocol's shape, no two deliveries of one answer share an id, and the
   deliveries match `expect.deliveries` in order and count.
3. Each case run twice gives the same answer.
4. A poll with no cursor answers a cursor, the one `expect.cursor` gives when it gives one. A
   connector that polls needs such a case.
5. A poll from an earlier case's cursor gives no delivery id that case gave. A connector that
   polls needs such a case.
6. A receive case that expects `accept: true` is accepted with its proof and refused with one byte
   of the proof changed, and again with the proof left out. Each receive case gets the `accept` it
   expects. A connector that receives needs a case that expects `accept: true`, with `prove`.
7. A report makes every exchange of its case with its body, sends no body with a method other than
   POST, PUT or PATCH, and answers `{ "ok": true }`. A connector that reports needs a report case.

## Rules

- Read the service's address from `settings.api`. The conformance kit then replays recorded events
  with no network, and the same setting serves a self-hosted service.
- Mark a delivery with `actor.bot: true` in three cases only. The service flags its account as a
  bot or an app. It is a comment your report wrote, known by the mark the report puts in it, such
  as `<!-- sous -->` where the service hides HTML comments in Markdown. Or its account is one the
  trigger's settings name as sous's own, such as GitHub's `self`, Jira's `account` or ClickUp's
  `user`. sous never reacts to a bot, so it never reacts to its own reports.
- Never mark every action of your token's user. That token is often the person's own, and their
  own label must start a run.
- Give stable ids. The same event gives the same id on every poll, since sous drops an id it saw
  in the last 30 days.
- Keep no state between calls. Put what the next poll needs in the cursor.
