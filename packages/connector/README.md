# @sous-run/connector

A connector is a small Node.js program that speaks one service for sous triggers. It polls the
service for new events, reads the service's webhooks, and posts a report when a run moves. This
package has the protocol's types and `defineConnector`, which turns one file into such a program.

```sh
npm install @sous-run/connector
```

## The protocol

sous runs `node <entry> <verb>` once per call, writes the request as JSON on stdin, and reads one
JSON answer on stdout. It kills a call after 60 seconds. The program's environment holds `PATH`,
`HOME`, `TMPDIR`, `LANG` and the trigger's secrets, nothing else.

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
| `kind` | text | `opened`, `labeled`, `unlabeled`, `commented`, `assigned`, `closed`, `reopened`, `updated`, or a kind of the service's own. |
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
  user: { login: string; type: string };
  created_at: string;
}

/** One event of the service as a delivery. */
function delivery(event: Event, self: string): Delivery {
  return {
    id: String(event.id),
    source: "tracker",
    kind: event.type,
    item: `tracker:${event.ticket}`,
    actor: { name: event.user.login, bot: event.user.type === "bot" || event.user.login === self },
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
    const me = (await (await fetch(`${settings.api}/me`, { headers })).json()) as { login: string };
    const answer = await fetch(`${settings.api}/events?after=${cursor ?? 0}`, { headers });
    if (!answer.ok) throw new Error(`The tracker answered ${answer.status} to the event list.`);
    const events = (await answer.json()) as Event[];
    return {
      deliveries: events.map((event) => delivery(event, me.login)),
      cursor: String(events.at(-1)?.id ?? cursor ?? 0),
    };
  },

  async receive({ headers, body, secrets }) {
    const sent = Buffer.from(headers["x-tracker-signature"] ?? "", "utf8");
    const good = Buffer.from(createHmac("sha256", secrets.TRACKER_HOOK_SECRET).update(body).digest("hex"), "utf8");
    if (sent.length !== good.length || !timingSafeEqual(sent, good)) return { accept: false, why: "The signature does not match." };
    return { accept: true, deliveries: [delivery(JSON.parse(body.toString("utf8")) as Event, "")] };
  },

  async report({ settings, item, text, link, secrets }) {
    if (!item) return;
    const answer = await fetch(`${settings.api}/tickets/${item.split(":")[1]}/comments`, {
      method: "POST",
      headers: { authorization: `Bearer ${secrets.TRACKER_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ text: link ? `${text} ${link}` : text }),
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

## Rules

- Read the service's address from `settings.api`. The conformance kit then replays recorded events
  with no network, and the same setting serves a self-hosted service.
- Mark events from your token's own user, and from accounts the service flags as bots, with
  `actor.bot: true`. sous never reacts to a bot, so it never reacts to its own reports.
- Give stable ids. The same event gives the same id on every poll, since sous drops an id it saw
  in the last 30 days.
- Keep no state between calls. Put what the next poll needs in the cursor.
