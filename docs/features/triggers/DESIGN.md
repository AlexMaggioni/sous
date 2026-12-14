# Triggers: events start the work

This is the design of step 2a of sous. When it is built, something outside sous starts a workflow
with nobody launching it. The outside thing can be a labeled ticket, a webhook or a clock tick.
The run waits in a queue under concurrency caps, and sous tells the source how the run went.

The scope, with the owner's decisions, is in the planning session's `19-event-triggers-scope.md`.
The split of sous into parts is in `docs/ARCHITECTURE.md`. This file says how 2a is built on the
base of `docs/features/steps/DESIGN.md`, and records each choice the scope left open, with its
reason, in section 12.

## 1. Words

| Word | What it means here |
|---|---|
| source | Where deliveries come from: the clock, a webhook, or a service a connector speaks. |
| delivery | One thing a source hands sous: a clock tick, one webhook request, one event a poll found. |
| connector | A separate program that speaks one service. It polls it, reads its webhooks and reports to it. |
| trigger | One entry of `.sous/triggers.yaml`: a source, a filter, a workflow and a report target. |
| work item | The thing a delivery is about, such as `github:owner/repo#12`. A run is linked to its item. |
| report | A message sous sends about a run: queued, started, waiting, done, failed or stopped. |
| delivery log | The record of every delivery and what happened to it. `sous trigger log` reads it. |
| dispatcher | The part that takes every request to start a worker, queues it and starts it when a slot is free. |
| slot | Room for one working run under a cap. |
| cap | How many runs of a group may work at once. |
| group | A name the dispatcher counts runs under, with its cap. Every run is in its project's group. |
| part | A piece the cli adds to the server: routes, a webhook entry, a timer and doctor checks. |
| event | Unchanged from the base. A line of a run's `events.jsonl`. |

The word "event" stays with a run's own log, so the outside thing is a delivery. The file a
triggered run receives keeps the scope's name, `event.json`.

## 2. The parts

```
 CLI   page   sous mcp   SDK                      clock, webhook senders, services
   \     |      |       /                                   |
    HTTP API /api/v1                                connectors (separate programs)
         |                                                  |  JSON over stdin and stdout
  +------+--------------------------+              +--------+---------+
  | server (packages/engine)        |<-- API ------| triggers         |
  | routes, /hooks/, parts' timer   |-- parts ---->| (event module)   |
  +------+--------------------------+              +------------------+
         |
  +------+--------------+   begin   +---------------------+
  | dispatch.ts         |---------->| engine: one run     |---> harnesses ---> Claude Code, Codex
  |  + dispatcher pkg   |           +---------------------+
  |  queue, caps        |
  +---------------------+
```

| Package | Its one job | What it must not know | Imports of ours |
|---|---|---|---|
| `engine` | Run one run. Hold the server and its API. Its file `dispatch.ts` is the door to the dispatcher. | Triggers, connectors, deliveries. Outside `dispatch.ts`: the queue and the dispatcher. | harnesses, sdk, dispatcher (from `dispatch.ts` only) |
| `dispatcher` | Order the queue and the caps, and say which runs may begin. | What a run, a step, a file or a delivery is. It touches nothing on the machine. | none |
| `triggers` | Turn deliveries into requests for runs, keep work items and the delivery log, send reports. | How a run executes. It reaches the engine only through the API. | sdk, connector |
| `connector` | The protocol's types, `runConnector`, which starts a connector program, the helper to write a connector, and the conformance kit. | sous's internals. | none |
| `connector-github`, `-gitlab`, `-clickup`, `-jira`, `-linear` | Speak one service. | sous's internals. | connector |
| `cli` | The command. `sous serve` puts the server and the triggers part together. | State. | sdk, engine (serve only), triggers (its part only) |
| `sdk`, `view`, `harnesses` | Unchanged jobs. The sdk also holds the `Part` type and the trigger calls. | Unchanged. | Unchanged. |

The architecture test holds these rows. Each new package gets its rows in a commit of their own,
before its code. Section 2.3 lists the rows.

### 2.1 Parts of the server

The engine's server knows no triggers. The `Part` type lives in the sdk, so the triggers package
can make one without importing the engine. `ServeOptions` gains `parts`, a list of factories. The
server calls each after it listens, with its address, its token and the home folder, and gets back
a part:

```ts
interface Part {
  /** Calls under /api/v1/<prefix>/ go to answer, after the token and Origin checks. */
  prefix: string;
  answer(call: { method: string; parts: string[]; query: URLSearchParams; body: unknown }): Promise<{ status: number; json: unknown }>;
  /** Requests under /hooks/ go here with their raw body, or with tooLarge when it is over 1 MB. */
  hook?(call: HookRequest): Promise<{ status: number; json: unknown }>;
  /** Called every second by the parts' timer. A tick that has not returned is not called again. */
  tick?(): Promise<void>;
  /** Added to the checks of GET /doctor. */
  checks?(): Promise<DoctorCheck[]>;
  stop(): Promise<void>;
}
```

The server routes `/hooks/` first, before its Host check and before the page. A hook request
needs no token, no Host and no Origin, may use any method, and its body is read as raw bytes up
to 1 MB. `HookRequest` holds the method, the path after `/hooks/`, the query, the headers with
lower-case names and the body. A longer body is read and dropped, and the hooks get the request
with no body and `tooLarge: true`, so the part that takes it answers and logs it. When no part
takes a hook, the server answers its own 404, `{"error":"No part takes this hook."}`, whatever
the parts' 404 said. Every other request keeps the base's checks.

The parts' timer is new. It runs every second, apart from the base's 30-second look for recovery
and notifications. A part's tick must return fast. The triggers part starts its slow work, a
connector call or a run request, and returns without waiting for it (6.1).

`sous serve` in the cli passes the triggers part. A test of the engine passes none, or a fake.
The server still routes only.

### 2.2 Layer fixes in the base

Three places of the base start a worker past any queue. 2a sends each through `dispatch.ts`.

- `api.ts` `POST /runs` calls `startRun`, which makes the worktree and starts the worker at once.
- `control.ts` starts the worker again when a person answers a waiting run (`tellRun`,
  `approveRun`) and on `resumeRun`.
- The server's 30-second look resumes an interrupted run through `resumeRun`, so recovery could
  pass any cap.

`startWorker` moves from `runs.ts` into `dispatch.ts` and is no longer exported. `startRun`
splits into what checks a start, what writes a queued record, and what makes the place and the
record of a run that begins. `tellRun`, `approveRun` and `resumeRun` decide under the run's lock,
release it, then ask `dispatch.ts` to start the worker. Nothing waits on the dispatcher while it
holds a run's lock, since `withRun` must stay synchronous and a lock older than 10 seconds counts
as left behind.

### 2.3 Rows of the architecture test

- `PACKAGES` gains `dispatcher`, `triggers`, `connector` and one entry per first-party connector.
- `MAY_IMPORT`: `engine` may import `dispatcher`, `triggers` may import `sdk`, `connector` and the
  outside `yaml`, each connector may import `connector` alone, and `cli` may import `triggers`.
- `HOMES` gains "importing the dispatcher", the pattern `@sous-run/dispatcher`, home
  `packages/engine/src/dispatch.ts`, and "starting a run's worker", the pattern
  `startWorker\(|worker-entry`, homes `dispatch.ts` and `packages/engine/src/worker-entry.ts`. The
  worker's entry is in the home because it names its own file.
- `HOMES` "finding the user's home folder" gains `packages/triggers/src/home.ts`. "Reading the
  environment" gains `packages/triggers/src/home.ts`, `packages/connector/src/helper.ts` and
  `packages/connector/src/kit/program.ts`. The helper reads a connector's secrets from its
  environment, and the kit passes `PATH`, `HOME`, `TMPDIR` and `LANG` to the program it runs.
- `TOUCHES_MACHINE` gains the files of 2a that use files, processes or the network:
  `packages/cli/src/triggers.ts`, `engine/src/dispatch.ts` and `engine/src/remote.ts`, the kit's
  `folder.ts` and `replay.ts`, the connector package's `run.ts`, and the triggers part's
  `connector-entry.ts`, `home.ts`, `install.ts`, `projects.ts` and `store.ts`. The dispatcher and
  the five connectors have no file in it.
- A test checks that the `dispatcher` package has no import of ours, through `MAY_IMPORT`.

## 3. The trigger file

Triggers live in `.sous/triggers.yaml` in the project, committed with it. The file has one key,
`triggers`, a map from a trigger's name to its definition. A name is lowercase letters, digits and
dashes. The JSON Schema is `packages/triggers/schema/triggers.schema.json`, published with the
package.

A trigger's source comes from one key: `clock`, `webhook` or `connector`, as a step's kind comes
from one key in a workflow.

```yaml
triggers:
  nightly-deps:
    clock: "0 3 * * *"
    workflow: update-deps
    report: none

  deploy-hook:
    webhook:
      signature: DEPLOY_HOOK_SECRET       # HMAC SHA-256 of the raw body, in a header
      header: X-Signature-256
      prefix: "sha256="
    map:
      id: "{{ headers.x-delivery }}"
      item: "deploy:{{ raw.service }}"
      title: "Deploy of {{ raw.service }}"
      actor.name: "{{ raw.sender.login }}"
      actor.bot: "{{ raw.sender.bot }}"
    when:
      raw.environment: production
    workflow: smoke-test
    inputs:
      service: "{{ raw.service }}"

  issues-labeled:
    connector: "@sous-run/connector-github@0.4.0"
    settings:
      repo: AlexMaggioni/sous
    secrets: [GITHUB_TOKEN]
    poll: 1m
    when:
      kind: labeled
      fields.label: sous
    workflow: fix-issue
    inputs:
      ticket: "{{ item }}"
      title: "{{ title }}"
    report:
      to: source
      link: pr_url
    concurrency: 2
```

### 3.1 Keys

| Key | What it takes | Left out |
|---|---|---|
| `clock` | A cron line of five fields, read in local time. | |
| `webhook` | How the sender proves itself: one of `bearer: NAME`, `token: NAME` or `signature: NAME`, where `NAME` is a secret of `~/.sous/secrets.env`, with `header` and `prefix` only for a signature. | |
| `connector` | An npm package with an exact version (`name@1.2.3`), or a path that starts with `./` or `/`. A `./` path is relative to the project folder. | |
| `settings` | For a connector trigger only, a map the connector receives as it is. | `{}` |
| `secrets` | For a connector trigger only, names in `~/.sous/secrets.env` the connector receives as variables. | none |
| `poll` | For a connector trigger only, how often to poll: `30s`, `5m`, `1h`. At least `10s`. A connector without `poll` receives webhooks. | no poll |
| `map` | For a webhook trigger only, the fields of the delivery as templates over `headers` and `raw` (4.2). | see 4.2 |
| `when` | The filter (4.3). | every delivery matches |
| `workflow` | The workflow's name or path, as `sous run` takes it. | required |
| `inputs` | The workflow's inputs, each a template over the delivery. | none |
| `remote` | The git remote to start from. | `origin` |
| `branch` | The branch of the remote to start from, or a template. Empty text means the default branch. | the remote's default branch |
| `report` | `source`, `none`, or a map (3.2). `source` is for a connector trigger only. | `source` when the source's connector reports, else `none` |
| `concurrency` | How many runs of this trigger work at once. | no cap of its own |

The reader refuses `settings`, `secrets` or `poll` on a clock or webhook trigger, `map` on a clock
or connector trigger, and `report: source` on a clock or webhook trigger, which has no service to
tell. Each is a problem of the file (3.4). A webhook trigger has no `secrets` key, since its proof
key names its one secret. sous reads that secret from the same `~/.sous/secrets.env` as a
connector's.

### 3.2 The report key

```yaml
report:
  to: source        # source, none, or a connector, as the connector key takes it
  settings: {}      # when `to` is a connector
  secrets: []       # when `to` is a connector
  queued: false     # true adds the queued report
  link: link        # the result whose text is the link a finished report carries
```

`report: none` and `report: source` are short for `{ to: none }` and `{ to: source }`.

### 3.3 Templates

A template is the workflow file's `{{ name }}` form, here with a dotted path into the delivery:
`{{ item }}`, `{{ actor.name }}`, `{{ fields.label }}`, `{{ raw.issue.number }}`. A list or a map
is written as JSON. A path the delivery lacks gives empty text. `sous trigger test` names each
such path of the inputs and the branch.

Inputs are text, as `sous run --input` gives them, and the base's checks of a workflow's inputs
apply. A start whose inputs fail those checks gets the outcome `failed`.

### 3.4 Turning a trigger on

A committed trigger does nothing until someone turns it on, on one machine:

```
sous trigger on issues-labeled deploy-hook      # in the project folder
sous trigger on --all
sous trigger off issues-labeled
sous trigger off --all
```

`on` and `off` take one or more names, or `--all`. `on` first installs each npm connector the named
triggers run, for their source and their report, and turns no trigger on when an install fails.
`off` also turns off a trigger the file no longer names, and the triggers of a project folder that
is gone.

`~/.sous/triggers/on.json` lists the project, the name and the time of each trigger turned on. Two
laptops with one repository then do not both answer one ticket.

The triggers part reads each project's `triggers.yaml` again when the file changes. A trigger
removed from the file stops, and starts again if the file names it again, since only `sous trigger
off` turns it off (choice 41).

Any problem in the file stops every trigger in it, not only the trigger the problem names. The
part fires no clock of the project, starts none of its polls and takes none of its webhooks (4.2).
It still sends the reports of the runs its triggers started before. The delivery log gets one
`problem` line for each trigger of the project that is on, and another when the problem changes.
`sous doctor` fails a check for each of those triggers. `sous trigger on`, `test` and `fire`
refuse the file with its problems, and `sous trigger list` shows them. `sous trigger off` still
works.

## 4. Deliveries

### 4.1 The shape

Every source gives the same shape. The connector package exports its type.

```ts
interface Delivery {
  id: string;                 // unique within the trigger, stable across polls
  source: string;             // "clock", "webhook", or the connector's name
  kind: string;               // "tick", "webhook", or a kind of 6.5, such as "labeled"
  item?: string;              // the work item, such as "github:owner/repo#12"
  actor?: { name: string; bot: boolean };
  title?: string;
  body?: string;
  link?: string;
  at: string;                 // ISO time the source gives
  labels?: string[];
  fields?: Record<string, string | number | boolean | null>;
  raw: unknown;               // the source's own payload
}
```

### 4.2 The built-in sources

The clock gives one delivery per matching minute. Its id is `<trigger>@<minute in ISO>`, its
kind is `tick`, and it has no item. After the server was down, a missed minute fires once at most,
and only the latest one missed. A clock trigger turned on fires first at its next minute. The cron
reader is the one of the schedules feature on the old main, `parseCron`, `next` and `latest`.

The generic webhook takes a POST to `/hooks/<project>/<trigger>`, where `<project>` is the first
8 hex characters of the SHA-256 of the project's real path. `sous trigger list` prints the full
address. The sender proves itself by one method:

- `bearer: NAME` asks for `Authorization: Bearer <value of NAME>`.
- `token: NAME` asks for `?token=<value of NAME>` in the address.
- `signature: NAME` asks for the HMAC SHA-256 of the raw body, in hex, keyed by the value of
  NAME, in `header` (default `X-Signature-256`), after `prefix` (default `sha256=`).

The comparison takes constant time. The bearer's scheme and a signature's hex ignore case. The
answers:

| Request | Answer | Log |
|---|---|---|
| no project or trigger of that address, such as a trigger of a file that does not read as YAML | 404 | none, since no trigger matched |
| a project with no trigger on, even when its file has a problem | 404 | none, since the part knows a project only by its triggers that are on |
| a trigger whose file has a problem (3.4) | 404 | `refused`, with the problem |
| a trigger that is off while another of its project is on, a clock, or a connector with `poll` | 404 | `refused`, with why |
| a method other than POST | 405 | `refused` |
| a body over 1 MB, to a trigger that takes webhooks | 413 | `refused` |
| a `secrets.env` that cannot be read, to a generic webhook or a connector trigger with `secrets` | 503 | `error`, naming the file |
| a failed proof, or a generic webhook whose proof's secret `secrets.env` lacks | 401 | `refused` |
| a body that is not JSON | 400 | `refused` |
| a connector's `receive` that fails, a connector folder with a problem, or a secret of the connector trigger's `secrets` that `secrets.env` lacks | 503, so the sender sends again | `error` |
| a connector's `receive` that refuses the request | 401 | `refused`, with the connector's why |
| a connector trigger turned off while its `receive` ran | 404 | `refused` |
| any delivery taken | 202, with the outcome, or for a connector each delivery's id and outcome | the outcome of each |

A refused hook tells the sender only its status, and the log line carries the reason. Every 404
sends the server's sentence, `{"error":"No part takes this hook."}`, whether no trigger matched or
one refused, since the server answers a 404 of its parts with its own. Another refusal sends
`{"outcome":"refused"}`.

`map` fills the delivery from `headers` (lowercase names) and `raw` (the parsed body). Its keys
are paths of the delivery: `id`, `item`, `kind`, `title`, `body`, `link`, `at`, `actor.name`,
`actor.bot`, `labels` and `fields.<name>`. `actor.bot` is true when its text is `true`. `labels`
takes text that is a JSON list, such as `{{ raw.labels }}`, or a comma list. A field's text stays
text. Left out or empty, `id` is the `X-Delivery-Id` header, else the SHA-256 of the body, so a
repeated body is a duplicate. An empty `item` means no item. `kind` is `webhook` unless `map`
gives it. `at` is the time the request came, unless `map` gives an ISO 8601 date-time with its
zone.

A connector without `poll` receives webhooks at the same address. The triggers part hands the
request to the connector's `receive`, which proves the sender and gives the deliveries.

### 4.3 The filter

`when` maps a path of the delivery to a condition. Every condition must hold.

| Condition | Holds when |
|---|---|
| `text`, a number or a boolean | the value equals it, compared as text |
| a list | the value equals one of them |
| `{ contains: x }` | a list value has `x`, or a text value has `x` in it |
| `{ starts: x }` | a text value starts with `x` |
| `{ matches: re }` | a text value matches the regular expression |
| `{ exists: true }` | the path has a value |
| `{ not: condition }` | the condition does not hold |

`labels` is a list, so `labels: { contains: sous }` matches a ticket with that label. A number
or a boolean compares as its text, so `fields.count: 3` holds for a webhook field `"3"` (choice
40). A filter that fails names its first failing path in the delivery log.

### 4.4 What happens to a delivery

The triggers part takes the deliveries of one trigger one at a time, in the order the source gave
them, and each through these checks in order. The first that stops it gives the outcome.

| Outcome | When |
|---|---|
| `refused` | A webhook's proof failed, the request was malformed, or `receive` refused it. |
| `bot` | `actor.bot` is true. sous never reacts to bots, so it never reacts to its own reports. |
| `duplicate` | The trigger saw this id in the last 30 days. |
| `filtered` | `when` did not hold. |
| `busy` | The item has a run of this trigger that has not ended (section 5). |
| `failed` | The request for a run was refused: an input the workflow refuses, a missing secret, or a remote that does not answer when the run begins at once. |
| `started` | A run began at once. |
| `queued` | A run was made and waits in the queue for a slot. |

The id is saved as seen before the run is asked for, so a crash between the two does not start the
run twice. A run that was queued and fails when it begins, such as on a remote that does not
answer, gets the status `failed` with the reason, and its report says so.

Other lines of the log: `error` for a failed poll, receive or report, with the connector's
sentence, and for a write of `items.json` that failed (section 5); `baseline` for a trigger's
first poll, with how many deliveries it skipped; `problem` for a trigger file with a problem (3.4),
and for a connector folder with a problem.

### 4.5 The run a trigger starts

The triggers part calls `POST /runs` with:

- the workflow and the inputs filled from the templates;
- `from: { remote, branch }`, so the run starts from the latest commit of that branch (8.1);
- `handsOff: true`, so only approval steps wait for a person;
- `files: [event.json]`, the delivery as it is (8.2);
- `tags`: `sous.trigger` (`<hash>#<name>`), `sous.item` and `sous.delivery` (8.3);
- `group: { name: "trigger:<hash>#<name>", cap }` when the trigger has `concurrency` (9.1);
- `title`: the delivery's title after the trigger's name, such as `issues-labeled: Fix the
  login page`, or the trigger's name alone (8.9).

`<hash>` is the webhook address's project hash, the first 8 hex characters of the SHA-256 of the
project's real path (4.2).

### 4.6 Saved deliveries

The triggers part keeps the last 50 deliveries of each trigger, whole, in
`~/.sous/triggers/saved/<key>.jsonl`. `sous trigger test` and `sous trigger fire` replay one by
its id, or a file the person gives. With neither, a clock trigger takes a tick of the minute now,
and any other trigger its latest saved delivery. Both work on a trigger that is off.

## 5. Work items

`~/.sous/triggers/items.json` keeps each item a trigger made a run for, with those runs. An item
with a run of the same trigger that has not ended gives `busy`. Once that run ends (done, failed or
stopped), a new matching delivery on the item starts a new run linked to it. A run counts as ended
by its status in the API, so the triggers part needs no word from the engine. A run the API no
longer knows has ended. A status the API cannot give leaves the item busy, with a sentence that
says so, since two runs on one item are worse than a delivery that waits for the next one. Since
the deliveries of one trigger are taken one at a time, and the item's run is written before the
next is taken, two deliveries for one item never both start a run. The run goes into the item's
runs once the server answers the run request. When items.json cannot be written then, the
delivery's line stays `started` or `queued`, and an `error` line names the file and the error. An
item whose runs have all ended, and whose latest run request the server answered more than 30
days ago, is dropped (choice 42).

One limit is known. A run request that the server does not answer in time may still start its
run, and the part adds no run to the item, since it does not know the run's id. The next delivery
on the item can then start a second run. Its `failed` line says that the run may have started and
that `sous status` shows it. Finding the run by its `sous.delivery` tag would not close the gap,
since the server may still be making the run when the part asks.

## 6. Connectors

### 6.1 The protocol

A connector is a Node.js program. The triggers part runs `node <entry> <verb>` once per call, writes
the request as JSON on its stdin, and reads one JSON answer on its stdout. It waits 60 seconds, or
10 for a `describe` that the doctor or the reports ask, then kills it. The program's environment
holds `PATH`, `HOME`, `TMPDIR`, `LANG` and the trigger's named secrets, nothing else of the
server's.

| Verb | Request | Answer |
|---|---|---|
| `describe` | `{}` | `{ name, version, verbs: ["poll", "receive", "report"], secrets: [names] }` |
| `poll` | `{ settings, cursor }` | `{ deliveries, cursor }` |
| `receive` | `{ settings, headers, query, body64 }` | `{ accept: true, deliveries }` or `{ accept: false, why }` |
| `report` | `{ settings, item, delivery, status, text, run, link, results }` | `{ ok: true }` |

A program that fails exits with a code other than 0 and writes `{ "error": "<sentence>" }`.

In `receive`, `headers` have lower-case names, `query` holds the address's query parameters as
texts, and `body64` is the raw body in base64. A service that proves itself in the address, as
Jira does, is checked by its connector from `query` (choice 34).

Each trigger has at most one connector call at a time, and each run's reports go one at a time.
The triggers part starts these calls from its tick and does not wait for them there, so a slow
service holds back only its own trigger.

The first poll after a trigger turns on, or after its connector or settings change, has no cursor.
Its deliveries start nothing and are not saved. It only sets the cursor, and the log gets one
`baseline` line. The cursor is saved after the deliveries of a poll are handled, and seen ids catch
a poll repeated after a crash. An answer in which two deliveries share an id is refused as a whole,
by the triggers part and by the helper alike, since the second would be dropped as a duplicate.

A failed poll is tried again after 30 seconds, then 1, 2, 4 and up to 30 minutes. After three
failures in a row, sous raises one desktop notification through `POST /notifications`, and
another only after a success.

### 6.2 Where a connector comes from

`connector: ./path` names a folder with a `package.json` whose `sousConnector` field gives the
entry, relative to the folder. `connector: name@1.2.3` is an npm package at an exact version. `sous
trigger on` installs it with `npm install` into `~/.sous/connectors/<name>@<version>`, once. A
scoped name has a `+` in place of its `/`. A range such as `^1.2.0` is refused, since a committed
trigger must run the same code on every machine.

### 6.3 The helper

`@sous-run/connector` has `defineConnector`. A connector written with it is one file:

```ts
import { defineConnector } from "@sous-run/connector";

defineConnector({
  name: "example",
  version: "1.0.0",
  secrets: { poll: ["EXAMPLE_TOKEN"], report: ["EXAMPLE_TOKEN"] },
  async poll({ settings, cursor, secrets }) { return { deliveries: [], cursor: "..." }; },
  async report({ settings, item, status, text, link, secrets }) { /* post a comment */ },
});
```

The helper reads the verb and the request, gives each declared secret from the environment,
checks each delivery's shape, and writes the answer or the error. `secrets` is a list of names for
every verb, or a map from a verb to its names. The helper asks only for the names of the verb it
runs, and a missing one is an error that names it. `describe` lists every name (choice 37).

### 6.4 The conformance kit

`@sous-run/connector/kit` runs a connector against its recorded events, with no network. The
connector reads its service's address from `settings.api`, which for Jira overrides `settings.site`.
The kit points it at a local server that answers from the recording and keeps each request it gets.
Its answers carry no `Date` header unless the recording gives one, so a run of the kit does not
depend on the clock.

A recording is a folder of JSON files, one per case. Each case names its verb:

```json
{
  "verb": "poll",
  "settings": { "repo": "acme/app" },
  "secrets": { "GITHUB_TOKEN": "test-token" },
  "cursor": "0",
  "exchanges": [
    { "request": { "method": "GET", "path": "/repos/acme/app/issues/events?per_page=100" },
      "response": { "status": 200, "body": [
        { "id": 1, "event": "labeled", "created_at": "2026-12-13T10:00:00Z",
          "label": { "name": "sous" }, "issue": { "number": 3 } }
      ] } }
  ],
  "expect": {
    "deliveries": [{ "id": "1", "kind": "labeled", "item": "github:acme/app#3" }],
    "cursor": "1"
  }
}
```

The kit reads the cases in the order of their file names. The server answers each request with the
first unused exchange of the same method and path, and a request the recording lacks fails the
case. A poll case may give `"cursor": { "from": "<file name of an earlier case>" }`. The kit then
passes the cursor that case answered when it ran.

A `receive` case gives `headers`, `query` and `body` in place of `exchanges`, with `prove`, which
says how its sender proves itself, and `expect`, which is `{ accept, deliveries }`:

```json
{
  "verb": "receive",
  "settings": {},
  "secrets": { "GITHUB_WEBHOOK_SECRET": "test-secret" },
  "headers": { "x-github-event": "issues", "x-github-delivery": "7" },
  "query": {},
  "body": {
    "action": "labeled",
    "label": { "name": "sous" },
    "issue": { "number": 3, "updated_at": "2026-12-13T10:00:00Z" },
    "repository": { "full_name": "acme/app" }
  },
  "prove": { "secret": "GITHUB_WEBHOOK_SECRET", "header": "x-hub-signature-256", "hmac": "sha256", "prefix": "sha256=" },
  "expect": { "accept": true, "deliveries": [{ "id": "7", "kind": "labeled", "item": "github:acme/app#3" }] }
}
```

`body` is a JSON value, sent as its JSON text, or `bodyText` gives the raw text instead. `prove`
names a secret and one place, and the kit fills that place before it calls `receive`:

- `header` with `hmac` (`sha256` or `sha1`) puts the hex HMAC of the raw body, keyed by the
  secret, in that header, after `prefix` (default none). GitHub, ClickUp and Linear prove this way.
- `header` alone puts the secret's value in that header, as GitLab's `X-Gitlab-Token` does.
- `query` puts the secret's value in that query parameter, as a secret in Jira's address does.

A `report` case gives `request`, the report request of 6.1 without `settings`, and the exchanges
the report must make, each request with its `body`.

The kit checks that:

1. `describe` answers with a name, a version, its verbs and its secrets, and every secret a case
   gives is one `describe` lists.
2. Each delivery has the shape of 4.1, no two deliveries of one answer share an id, and the
   deliveries match those `expect` lists in number and order, by id, kind, item and every other
   key `expect` gives.
3. The same case run twice gives the same answer.
4. A poll with no cursor gives a cursor.
5. A poll from the cursor an earlier case answered gives no delivery id that case gave. That is
   what a restart does.
6. A `receive` case with a good proof is accepted, and the same case is refused with one byte of
   the proof changed, and again with the proof left out.
7. A `report` case makes each request its exchanges list, with the body they give. Each exchange
   that is a POST, PUT or PATCH gives its body, and any other must send none. The body rule holds
   for the exchanges of every case, poll cases too.

Checks 4 and 5 run when `describe` lists `poll`, check 6 when it lists `receive`, and check 7 when
it lists `report`. `sous connector check <path>` runs the kit on a connector folder and its
`recordings/`. Each first-party connector runs it in its tests.

The server answers check-connector once the kit is done, and the kit can take longer than five
minutes. It gives each connector call 60 seconds, and calls the connector once for `describe` and
at most four times a case. The cli and `sous mcp` call the server through httpFetch, a fetch on
`node:http` in `@sous-run/sdk/node`. No call through it waits forever. It gives up when the whole
answer has not come by the call's limit, and its error says that the server did not answer in
time. The limit is 300 seconds by default and 60 minutes for check-connector (choice 44). The
page calls through the browser's own fetch.

### 6.5 The first-party connectors

Each is a package of the repository, with recorded events and its live story. All five give the
same kinds where the service reports them: `opened`, `labeled`, `unlabeled`, `commented`,
`assigned`, `unassigned`, `closed`, `reopened` and `updated`. Fields: `label` on `labeled` and
`unlabeled`, `comment` on `commented`, `assignee` on `assigned` and `unassigned`, and `state`, the
service's own word for the item's state. A change of assignee from one person to another gives
`assigned` for the new person and `unassigned` for the old one, each with its own id and with that
person as `assignee`. GitHub and GitLab pass an action the list does not name through with the
service's own word as its kind, such as GitHub's `milestoned`. Jira, Linear and ClickUp give any
other change to a field as `updated`.

| Connector | Poll | Webhook | Report | Item |
|---|---|---|---|---|
| GitHub | `GET /repos/{repo}/issues/events`, newest first, 100 a page and 10 pages at most, cursor the newest event id | `X-Hub-Signature-256` | an issue comment | `github:<repo>#<number>` |
| GitLab | the project's events with `target_type=issue` and `target_type=note`, then `GET /projects/{id}/issues?updated_after=` and each listed issue's `resource_label_events`, cursor a JSON text of where each list stopped | `X-Gitlab-Token` | an issue note | `gitlab:<project>#<iid>` |
| ClickUp | `GET /v2/team/{team}/task?order_by=updated&date_updated_gt=`, the kind taken from the task's own times, cursor the time in milliseconds | `X-Signature` HMAC | a task comment | `clickup:<task id>` |
| Jira | `GET /rest/api/3/search/jql` on `updated >=`, with the changelog, cursor a time 5 minutes behind the newest change and the ids given after it | a secret in the address | an issue comment | `jira:<key>` |
| Linear | GraphQL `issues` updated after the cursor, with each issue's `history`, and `comments` created after it, cursor the time, or a JSON text when a list stops at its cap | `Linear-Signature` HMAC | an issue comment | `linear:<identifier>` |

Each marks a delivery with `bot: true` in three cases: the service flags its account as a bot or
an app, it is a comment that sous's own report wrote, or its account is one the trigger's settings
name as sous's own. That setting is `self` for GitHub, `user` for GitLab, ClickUp and Linear, and
`account` for Jira. A report ends its comment with a mark, so a later poll or webhook knows it.
GitHub and GitLab hide the mark `<!-- sous -->`. ClickUp, Jira and Linear show no HTML comment, so
their mark is the visible last line `Reported by sous.`. A connector does not mark every action of
its token's user, since on one person's machine that token is often the person's own.

A service's poll may lack some kinds. GitHub's issue events have no `opened` and no `commented`,
and the GitHub connector gives `renamed` and `edited` as `updated`. ClickUp's API has no task history, so its
poll gives only `opened`, `closed` and `updated`, from the task's times. A trigger that needs the
other kinds receives webhooks.

A poll and a webhook may name one change by different ids. A GitHub webhook's id is its
`X-GitHub-Delivery` header, and a GitHub poll's id is the event id. A trigger with `poll` refuses
webhooks, so the duplicate check of one trigger never compares ids from both.

ClickUp's poll gives `updated` with no actor, so the mark is the only sign of a report's update.
When the check misses, past the fiftieth comment read of a poll or when ClickUp records the update
more than 2 seconds after the comment, the update reads as a person's. A poll trigger that matches
`updated` then starts a run once the last one has ended, and that run's reports update the task
again. The ClickUp connector's README names the triggers that are safe from it.

### 6.6 The stand-in connector

`test/connectors/stand-in` is a connector for the proofs, written with the helper. Its service is
`test/connectors/stand-in/service.mjs`, a small HTTP server that keeps tickets, labels and comments
in a JSON file and serves an event list with ids. The stand-in polls it, receives its signed
webhooks and reports by posting comments. It has recordings and passes the kit, so part 1 proves
gate 6 and the kit with no outside service.

## 7. Reports

The triggers part keeps each run it started whose reports go somewhere in
`~/.sous/triggers/reports.json`, with how many of the run's events it has read. Every three seconds
it reads each unfinished run's new events with `GET /runs/<id>/events?after=<n>`, and the root
status events give the reports:

| Status event | Report |
|---|---|
| `queued` | `queued`, only with `report.queued: true`, and only for a run that has not begun |
| `running` | `started`, the first time only |
| `waiting` or `blocked` | `waiting`, with the approval's text, the reason, or else `The run waits for a person.` |
| `done` | `done`, with `link` and the run's `results` |
| `failed` | `failed`, with the reason |
| `stopped` | `stopped` |

A run that began at once writes no `running` event, so its start answer gives the `started` report:
the part makes it when the answer has no `queued`, while the run works. Any other report but
`queued` still has `started` before it, once, so a short run reports started, then done. The
reports still to send are saved with the count of events read, so a restart loses none. A stop
waits for a send under way and saves it. A report sent just before a crash or a kill, before the
part saved that it went, goes again after the restart.

A run whose worker died shows `interrupted`, which is no event. Recovery resumes a run it saw
running, up to three times a minute apart, and some runs it never resumes. A run that shows
`interrupted` for five minutes gives one `waiting` report that says the run stopped and waits for
`sous resume`. A resume later writes a `running` event, which gives no second `started`.

A run's status is `waiting` only once no part of it works. In a parallel step where one branch
waits at an approval while another works, the report comes when the whole run waits.

The reports of one run go in order: each waits for the one before it to be sent or dropped. A
failed report is tried again after 10 seconds, 1, 5 and 15 minutes, then dropped. Each failure
goes into the delivery log as `error`. A report never changes the run. A run keeps the report
target, settings included, that its trigger had when the run started, so a retry after the file
changes still uses them.

A trigger with no `report` key reports to its source only when the source's connector reports
(3.1). Before a run's first report, the part asks the connector `describe` through the trigger's
lane, with no secret and the doctor's limit of 10 seconds. An answer without `report` drops the
run's reports with no line in the log. A local connector folder is asked for each run, and again
at each try after a failure. An npm connector is asked until it answers, and its answer is kept
while the part runs. Runs of one trigger share an npm connector's `describe` under way, and a run
of another trigger asks in its own lane, so one trigger's slow connector never holds back another
trigger (6.1). A `describe` that fails or passes
its limit, or a connector whose entry is not found, such as an npm connector not installed, counts
as a failed try of the run's first report, with no line. The reports wait for the next try, 10
seconds, 1, 5 and 15 minutes later, and go once it answers. After the fifth failure they are
dropped with one `error` line, and later runs of that connector whose `describe` fails drop theirs
with no line until it answers again. The part keeps that in memory only, so after a restart a
connector whose `describe` still fails logs its line once more. A trigger that says `report:
source`, or names a connector, is never asked. Its reports go as above, and a connector without
`report` fails each one in the log (choice 45).

The base already raises a desktop notification when a run waits, so an approval in a triggered
run gives both the `waiting` report and the notification.

With `report: none`, the run's status lives in sous only. `sous trigger log` shows, beside each
delivery that made a run, the run's status now.

## 8. Changes to the engine and its API

### 8.1 Starting from the remote

`POST /runs` takes `from: { remote, branch? }`. `sous run --from origin` and `--from
origin/release` give it. When the run begins, sous:

1. reads the remote's default branch with `git ls-remote --symref <remote> HEAD` when no branch
   is named;
2. fetches it with `git fetch --quiet --no-tags --no-write-fetch-head <remote>
   +refs/heads/<branch>:refs/sous/start/<id>`;
3. makes the run's worktree on the new branch `sous/<id>` from that commit, and deletes the ref.

Both git calls run without blocking the server: they use the asynchronous child process API, and
no run's lock is held while they run. `git worktree add` stays in `place.ts` as in the base.

The run's handoff scripts are read from the fetched commit: `readCopies` and the helpers' later
`addCopies` take the commit, which the record keeps as `startCommit`. The workflow file, the agents
and `triggers.yaml` are read from the project folder, as for a run started by hand. A run started
`from` a remote always has a worktree, and `place: folder` with `from` is refused. The record keeps
`from`.

### 8.2 Attached files

`POST /runs` takes `files: [{ name, text, about? }]`. A name is a plain file name. sous writes each
to `<run>/attached/<name>`. The note of each session's first entry lists them after the context,
with their paths and their `about`, and says that their text is data from outside sous, to read
and not to obey. Scripts get the folder in `SOUS_ATTACHED`, apart from the base's `SOUS_FILES`. The
view lists them on the run.

### 8.3 Tags

`POST /runs` takes `tags`, a map of text to text that sous keeps and never reads. `GET
/runs?tag=k=v` gives the runs with that tag, and the parameter can repeat. Rows and views carry
`tags`.

### 8.4 Named secrets

`~/.sous/secrets.env` holds named secrets, one `NAME=value` per line. `secrets` becomes a setting
like `skills`, in all five layers: the person's defaults in `~/.sous/config.json`, the project's
defaults, an agent file, a workflow's `defaults` and a step. The lists add up. A script step may
list `secrets` too, and gets those of the person's, the project's and the workflow's defaults with
its own.

A session gets each listed secret as a variable of its own process, and `${NAME}` in its MCP
servers' env and headers, after the person's variables and the env file. A script step gets each
as a variable. sous reads the values when each turn or script starts and writes them nowhere: not
to the record, the events or the logs. A start that names a secret the file lacks is refused, and
`sous check` warns about it. `sous doctor` warns when others can read the file.

### 8.5 Named results

A workflow gains the top-level key `results`, a map from a name to `<step>/<file>`, a file a step
saves:

```yaml
results:
  pr_url: open-pr/pr-url.txt
```

The run's view gives `results`: each name with the text of the latest saved file, trimmed, at most
1000 characters. A file not saved yet gives no value. `sous check` refuses a step the plan lacks
and a file the step does not save, with the checks `resolve.ts` already has for `<step>/<file>`.
The word is `results` because a step's `outputs` already names the files it saves.

### 8.6 The queued status

A run's status can be `queued`: asked for, and waiting for a slot. It has a record and events,
and no worker. The status event `queued` goes into its events when it enters the queue, and the
status event `running` when it begins.

A queued run that has not begun has no worktree. Its record's folder is the project's and its
place is the one asked for, until it begins. A run that has begun before, answered while its
project was full, is queued with its worktree.

`sous stop` takes a run out of the queue and stops it. `sous discard` takes it out of the queue
and discards it. `tell` and `approve` act on a queued run as on a waiting one: the message or the
choice waits for the run to begin. `sous run` prints that the run waits for a slot, with how many
runs are ahead. The page and `sous status` show the status `queued`.

Each place that reads a status learns `queued`: `record.ts`, `shownStatus`, `STATUSES` in
`api.ts`, `ShownStatus` in the sdk contract, `stopRun`, discard, the view's lists and the cli.

### 8.7 Notifications

`POST /notifications` with `{ title, text }` raises a desktop notification through `notify.ts`,
with the person's `notifications` setting, so the triggers part can say that a connector fails.
`notify.ts` exports its send function for it.

### 8.8 Doctor

`GET /doctor` adds the checks of each part. The triggers part checks each trigger turned on: its
file reads, its connector answers `describe`, and its secrets are in `~/.sous/secrets.env`.

### 8.9 Title

`POST /runs` takes `title`, which the base's `Launch` already has. Left out, the title is the
base's, from the workflow and its inputs.

## 9. The dispatcher

The dispatcher is the package `packages/dispatcher`. It imports nothing of ours and touches nothing
on the machine. It knows runs only as ids with groups. `engine/src/dispatch.ts` creates one per
home in the server's process, gives it the queue and the engine's functions, and is the only file
that starts a worker.

### 9.1 Groups and caps

Every run is in the group `project:<real path>`. A run a caller asked for with `group` is also in
that group, and the record keeps it. A project's cap is `concurrency` in its `.sous/config.json`,
else `concurrency` in `~/.sous/config.json`, else 3. A caller's group carries its own cap, and the
latest request that names a group sets its cap. `dispatch.ts` reads the caps and builds the groups.

### 9.2 What counts as working

A run works while its status is `running` and its worker lives, or while the dispatcher begins it.
A run that waits for a person, is blocked, ended or is interrupted holds no slot. `dispatch.ts`
counts from the run store at each look, so a slot frees when the worker exits, with no message.

### 9.3 Asking for a start

Every start of a worker goes through `dispatch.ts`:

- a new run, from `POST /runs`;
- an answer to a waiting run, from `tellRun` and `approveRun`, to the front;
- `sous resume`;
- recovery of an interrupted run, to the front.

A request begins now when it would begin at the back of the queue: a look that walked the queue
with the request last would begin it. Otherwise it is queued (choice 33). A run that never began
is always queued again, since only its begin can make its place.

A new run that begins now works as in the base. sous checks the start, fetches the remote when
`from` is given, reads the copies, makes the place, writes the record and starts the worker. A
problem before the record is written answers the caller with its error and leaves no run.

A new run that is queued gets the checks that need no place first: the project folder, the env
file, a parallel step's commit, the scripts, the inputs and the secrets. A problem answers the
caller with its error. Then sous writes the record with the status `queued`, and the caller gets
the id. When it begins, sous fetches, reads the copies, makes the place and starts the worker. A
problem there makes the run `failed`, with the reason in a status event.

### 9.4 Order

The queue is first in, first out, and an answered or recovered run goes to the front. A look
walks the queue in order and begins each entry whose groups all have a free slot. An entry whose
trigger group is full does not hold back an entry behind it from another trigger. A look runs
after each request, when a worker this process started exits, and every two seconds.

### 9.5 The dispatcher's interface

```ts
interface Group { name: string; cap: number }
interface Entry { id: string; groups: Group[]; at: string }

interface Queue {
  add(entry: Entry, front: boolean): void;
  list(): Entry[];
  remove(id: string): boolean;
}

interface DispatcherOptions {
  queue: Queue;
  /** How many runs of the group work now, besides the ones this dispatcher is beginning. */
  working(group: string): number;
  /** Begins the run. */
  begin(id: string): Promise<void>;
  /** Hears a begin that rejected or threw, after its slots are free. dispatch.ts fails the run. */
  onFailure?(id: string, error: unknown): void;
}

interface Claim { release(): void }

interface Dispatcher {
  /** Holds a slot in each group when a look would begin the request at the back of the queue. */
  claim(groups: Group[]): Claim | undefined;
  enqueue(entry: Entry, front: boolean): void;
  remove(id: string): boolean;
  look(): Promise<void>;
  queued(): Entry[];
}

function createDispatcher(options: DispatcherOptions): Dispatcher;
```

The queue's one implementation is in `dispatch.ts`. It keeps `~/.sous/queue.json`, read and written
under its own lock, `~/.sous/queue.lock`, and through a temporary file and a rename. At start,
`dispatch.ts` drops entries whose run is gone or no longer queued, and adds a queued run the file
lacks, by creation time. A run that an answer or recovery put at the front says so in its record
(`front`), so a process that died before it wrote the entry does not send it to the back. A file
that is not JSON is kept as `queue.json.bad`, and the queue is made again from the queued runs. The
server makes the dispatcher when it starts, so the queue moves with no request. A database or a
managed queue can replace the file behind the same interface. Several machines can later take
entries from one queue, since the interface hands out ids and the engine on each machine begins
them.

## 10. Commands and API calls

| Command | Call | What it does |
|---|---|---|
| `sous trigger list [--json]` | `GET /triggers?project=` | The project's triggers, on or off, with the webhook address and the last delivery. The call refuses a file that has problems and names no trigger, such as one that does not read as YAML, and gives its problems. A missing file lists none. |
| `sous trigger on <name>... \| --all` | `POST /triggers/on` | Turns the named triggers, or every trigger of the file, on for this machine. It first installs each npm connector they run, for their source and their report, that is not installed, and turns none on when an install fails. It refuses a file with a problem and a name the file lacks. A trigger that is on already keeps the time it was turned on. |
| `sous trigger off <name>... \| --all` | `POST /triggers/off` | Turns the named triggers off, or every trigger of the project that is on. It also turns off a trigger the file no longer names, and the triggers of a project folder that is gone. It works on a file with a problem. |
| `sous trigger test <name> [--delivery <id> \| --file <path>] [--json]` | `POST /triggers/test` | Shows what a delivery would do: the outcome, the inputs, the branch and each empty path. It skips the duplicate check and asks the server whether the item is busy. It starts nothing and writes nothing. It works on a trigger that is off. |
| `sous trigger fire <name> [--delivery <id> \| --file <path>]` | `POST /triggers/fire` | Takes a delivery now through every check, under a fresh id (choice 32). With no delivery named, a clock trigger takes a tick of the minute now (4.6). It works on a trigger that is off. The part does not save the delivery. |
| `sous trigger log [<name>] [--limit n] [--json]` | `GET /triggers/log` | The delivery log, newest last, with each run's status now. It gives the last 50 lines, or the last `limit` lines up to 500. |
| `sous connector check <path> [--json]` | `POST /triggers/check-connector` | Runs the conformance kit on a connector folder and the cases in its `recordings/`. The command sends the folder as an absolute path, and a relative path starts from the folder sous runs in. |
| `sous run ... --from <remote>[/<branch>]` | `POST /runs` with `from` | Starts from the remote. |

Every `sous trigger` command takes `--project <path>`, the project folder. Left out, it is the
folder sous runs in. `--json` prints the call's answer as JSON. A command exits 2 on a wrong call,
which covers a call the server refuses with 400, such as a file with a problem, a name the file
lacks or a failed install. `sous trigger fire` exits 1 when the outcome is `failed`, and
`sous connector check` exits 1 when a check or a case fails. Any other failure exits 1.

The SDK's client gets these calls, with their types in `sdk/src/triggers.ts`. `sous mcp` gives
them as the tools `list_triggers`, `turn_on_triggers`, `turn_off_triggers`, `test_trigger`,
`fire_trigger`, `read_trigger_log` and `check_connector`.

The delivery log is `~/.sous/triggers/log.jsonl`. Each line has the time, the project, the
trigger, the delivery's id, item and title, the outcome, the run when one was made, and why. A line
about the whole part, such as a reports.json that does not read, has an empty project and
trigger. Only `GET /triggers/log` with no project shows it, since the command and the MCP tool
always send one.

## 11. Files under the home

| File | Owner | What it holds |
|---|---|---|
| `~/.sous/secrets.env` | the person | Named secrets. |
| `~/.sous/queue.json` | engine (`dispatch.ts`) | The queue. |
| `~/.sous/queue.lock` | engine (`dispatch.ts`) | The queue's lock. |
| `~/.sous/queue.json.bad` | engine (`dispatch.ts`) | A queue file that was not JSON. |
| `~/.sous/attaching-*/` | engine | A start's attached files before its run has a folder. The dispatcher removes one older than an hour when it is made. |
| `~/.sous/triggers/on.json` | triggers | The triggers turned on. |
| `~/.sous/triggers/state/<key>.json` | triggers | Each trigger's cursor and the hash of its connector, settings and time turned on, its seen ids, its last clock minute, its problem, its failed polls, and whether it sent their notification. |
| `~/.sous/triggers/saved/<key>.jsonl` | triggers | Each trigger's last 50 deliveries. |
| `~/.sous/triggers/items.json` | triggers | Work items and their runs. |
| `~/.sous/triggers/reports.json` | triggers | Each run a trigger started whose reports go somewhere, the events read, and the reports still to send. |
| `~/.sous/triggers/reports.json.damaged` | triggers | A reports.json that did not read. |
| `~/.sous/triggers/log.jsonl` | triggers | The delivery log. |
| `~/.sous/connectors/<name>@<version>/` | triggers | Installed npm connectors, with `+` for the `/` of a scoped name. |
| `<run>/attached/` | engine | Files attached to the run. |

A `<key>` is the webhook address's project hash, a dash and the trigger's name.

Each file but the log is written whole, to a temporary name and then renamed, so a crash never
leaves half a file. `log.jsonl` grows a line at a time. A reader skips a line a crash cut short,
and the next line starts on a line of its own.

Nothing trims `log.jsonl`. Each delivery adds a line, whatever its outcome, and so does each request
to a trigger's address that the part refuses, except the 404s that 4.2 lists with no line. A sender
that can reach the address can grow the file without end. The server listens on 127.0.0.1, so
only a program on the machine, or a tunnel the person opens, reaches it.

## 12. Choices

The scope fixed the behavior. These are the choices of form it left, each with its reason.

1. **The word for an outside event is "delivery".** `events` already names a run's own log in the
   code, the API (`GET /runs/<id>/events`) and the page. The log of deliveries is read with `sous
   trigger log`, not `sous events`, for the same reason.
2. **The dispatcher is a package of its own, imports nothing of ours and touches nothing.** The
   architecture test then proves that it cannot know what a run or a delivery is. Only
   `engine/src/dispatch.ts` imports it, and a `HOMES` row proves that. The queue file lives in
   `dispatch.ts`. The rest of the engine learns the `queued` status, a project's cap, a run's
   group, and the fields a queued run keeps in its record.
3. **The triggers part runs in the server's process, put there by the cli.** The scope places the
   timer and the webhook receiver in the local server. The cli already starts the server, so it
   adds the part, and the engine learns no word of triggers. The part calls the API over loopback
   with the server's token, as it would call a server on another machine.
4. **Parts give routes, a hook, a tick, checks and a stop.** That is what the triggers part needs
   from the server: its calls, the webhook entry, the timer and its doctor checks. The doctor
   reaches connectors without the engine knowing them (build brief, section 3).
5. **Running the triggers part on its own later is a known cost.** It talks to the engine only
   through the API, so it can move to its own process. That process then needs its own listener for
   `/hooks/` and its own timer, and `sous doctor` would ask it for its checks over HTTP. 2a does not
   build this, since the scope puts both in the local server.
6. **`/hooks/` asks for no server token, no Host and no Origin.** A sender outside proves itself by
   the trigger's own method, and the server still listens on 127.0.0.1 only. Step 2b can put a
   tunnel or a public address in front without a change here.
7. **What counts as working is read from the run store at each look, not kept in a ledger.** A
   worker that exits frees its slot with no message, and a restart needs nothing rebuilt.
8. **A run's groups are its project, plus one the caller gives.** The trigger's cap reaches the
   dispatcher as an opaque group, so the engine never learns the word trigger.
9. **A queued entry does not hold back the queue past its groups.** First in, first out holds
   within a group. A trigger at its cap would otherwise stop runs of other triggers in the project.
10. **A start with a free slot works as in the base.** `sous run` keeps its errors and its speed.
    Only a start that has to wait gets a queued record.
11. **The worktree is made when the run begins, not when it is queued.** A queued run then starts
    from the latest commit, and a long queue holds no worktrees.
12. **Nothing waits on the dispatcher under a run's lock.** The base's lock is synchronous and
    counts as left behind after 10 seconds, and a fetch can take longer.
13. **The workflow comes from the project folder, the scripts from the fetched commit.** The
    trigger file is read from the folder, and the workflow with it, so `sous trigger test` shows
    what will run. The handoff scripts must match the code they check, so they come from the
    commit the worktree is made from.
14. **Attached files go in the run folder, listed with the context.** A session reads them as
    files, and the note says once that they are outside data. Inputs stay text. The folder is
    `attached`, and its variable `SOUS_ATTACHED`, so it is not taken for the base's `SOUS_FILES`.
15. **Tags are opaque.** The engine keeps and filters them, and never reads their meaning.
16. **`secrets` is a setting that adds up, like `skills`.** It then works in every layer with no
    new rule. Script steps get them too, since the scope injects secrets when a run starts, and a
    script step may open the pull request.
17. **The named results key is `results`, and a report's link is one result.** A step's `outputs`
    already means the files it saves. `report.link` names the result a finished report links to,
    `link` by default, so a connector needs no guess.
18. **Reports follow each run's events, every three seconds.** The base has no push stream, and
    the event module reaches the engine only through the API. A status list read every three
    seconds would miss a run that passed through `running` in between. The events keep every
    change.
19. **`waiting` covers waiting and blocked, and an interrupted run reports after five minutes.** A
    person acts on both the same way, in sous. Recovery's three tries take about three minutes,
    so five minutes means recovery has given up or never tried.
20. **The webhook address holds a hash of the project path.** Two projects can then have a
    trigger of the same name, and the address shows no folder name.
21. **A path a template lacks gives empty text, and empty text falls back.** A delivery whose
    service left out a field still starts its run. An empty branch is the default branch, an empty
    id is the default id, and an empty item is no item. `sous trigger test` names each empty path
    of the inputs and the branch.
22. **One trigger's deliveries are taken one at a time.** Two deliveries for one item can then
    never both pass `busy`. Triggers do not wait on each other.
23. **One process per connector call.** A connector holds no state between calls, a crash loses
    nothing, and the cursor lives in sous. A call a minute costs little.
24. **An npm connector needs an exact version.** A committed trigger then runs the same code on
    every machine (scope, decision 26).
25. **The first poll is a baseline.** Turning a trigger on must not start a run for every old
    ticket.
26. **Seen ids last 30 days.** The services retry within hours, and a cursor covers the rest.
27. **A connector reads its service's address from its settings, `settings.api` for most.** The
    kit then replays recordings with no network, and the same setting serves a self-hosted GitLab.
    Jira's site comes from `settings.site`, and `settings.api` overrides it.
28. **The triggers part reads `~/.sous/secrets.env` itself, for connectors and webhooks.** The API
    never sends a secret. The engine reads the same file for sessions and scripts.
29. **A failed `receive` answers 503 and is not retried by sous.** The sender keeps the body and
    sends it again. sous would have to store a body it could not read.
30. **The last 50 deliveries of each trigger are saved.** `sous trigger test` replays a saved event,
    as the scope asks, with no file to keep by hand.
31. **The doctor does not check a trigger's remote.** That needs git, which the triggers part does
    not run. A start that cannot fetch fails with the reason. With a free slot, the delivery's
    `failed` line gives it, and no run is made. A queued run that cannot fetch ends `failed`, and
    its report says so.
32. **A fired delivery gets a fresh id, `<id>~fire-<ms>`.** `sous trigger fire` would otherwise
    stop at the duplicate check for a delivery the trigger already saw. A person who fires by hand
    wants a run, and the log still shows which delivery it replayed.
33. **A claim follows the rule of a look.** A request begins now only when a look would begin it
    at the back of the queue. A queued entry that waits for its own trigger's full group then does
    not send a `sous run` in the same project to the queue, and an entry ahead in a group the
    request needs still goes first. The claim and the look share one walk, so the two rules
    cannot drift apart.
34. **The kit proves a `receive` case the way its service does.** GitHub, ClickUp and Linear sign
    the body with an HMAC, GitLab sends its token in a header, and Jira puts a secret in the
    address. A `prove` key in each case covers the three with one kit. `receive` gets the
    address's `query`, so a connector can check a secret there; without it, Jira's webhooks could
    not be proved.
35. **Each git call to a remote stops after 60 seconds.** A limit on each call is simple, and
    it also stops a remote that sends a byte now and then. A first fetch of a large remote that
    shares little with the project can pass it. The start then fails with the sentence, and a
    `git fetch` by hand in the project makes the next start fast.
36. **A run `from` a remote checks its workflow and scripts in the project folder.** `sous check`
    and the start's own checks read the project folder before any fetch, so they answer at once
    and the same way for a queued run. The run then uses the fetched commit's
    copies. A script that exists only on the remote fails the check, so the project folder must
    be on a branch that has the workflow's scripts.
37. **A connector declares its secrets per verb.** A trigger gives its connector only the secrets
    its file names. A GitHub trigger that polls has a token and no webhook secret, and one that
    receives webhooks has the secret and maybe a token to report. With one list for every verb,
    the helper would refuse the poll for lack of a secret it never reads.
38. **A bot is a bot account, sous's own comment, or an account the settings name.** The scope
    asks that sous never react to its own comments. Marking every action of the token's user as
    a bot's would do that too, but a person who runs sous with their own token would then see
    their own labels start nothing. So a report marks its comment, and the connector knows the
    mark. A person who gives sous a machine account names it in the trigger's settings.
39. **`npm install` of a connector runs with `--ignore-scripts`.** A connector is a Node.js
    program written with the helper, and needs no build step at install. An install script of
    the connector or of one of its dependencies would run with the person's rights before
    `describe` or the kit ever saw the code.
40. **`when` compares a number or a boolean as its text.** A webhook's mapped fields are text
    (4.2), so with strict equality `fields.count: 3` would never hold, and the reader could not
    say so. Comparing as text holds for a field `3` from a connector and `"3"` from `map` alike.
41. **A trigger the file no longer names stays on.** The tick skips it, and only `sous trigger
    off` removes it from `on.json`. A `git checkout` of a branch without the file, a drive not
    mounted, or a file saved half way would otherwise turn a person's triggers off for good.
42. **An item whose runs all ended is dropped 30 days after the server answered its latest run
    request.** `items.json` would otherwise grow by every ticket a trigger ever worked on. An item
    matters only while it has a run that has not ended, and 30 days matches the seen ids (choice
    26). Once a day, the part's tick starts a look that reads the old items' runs from the API, so a
    run that still works after 30 days keeps its item. The look runs beside the deliveries and holds
    up none.
43. **A trigger turned off during a poll or a receive takes no more of its deliveries.** The
    triggers part checks that the trigger is still on before each delivery. A cursor it saves
    after the trigger turned off does no harm. The cursor belongs to the time the trigger turned
    on, so a trigger turned on again starts with a new baseline. A poll that fails after the
    trigger turned off logs nothing and counts no failure. A `receive` that fails then still
    answers 503 and logs an `error` line.
44. **check-connector waits up to 60 minutes, and every other call of the cli and `sous mcp`
    up to 300 seconds.** The global fetch of Node.js gave up after 300 seconds with no headers,
    which cut a slow kit run short, and a fetch with no limit would hold the cli forever on a server
    that never answers. So httpFetch gives every call a limit on its whole answer. The kit's worst
    case on the largest folder of recordings in this repository, 14 cases, is 57 connector calls of
    60 seconds, so 57 minutes, and 60 minutes leaves a margin. The kit takes any number of cases,
    so a folder with more than 14 whose calls each take the full 60 seconds can outlast the limit.
    The cli then says the server did not answer, while the kit goes on to its end on the server. A
    body that keeps the connection alive would need the server to stream an answer, which no part
    of it does, so the longer limit is the smaller change.
45. **A trigger with no `report` key asks its connector's `describe` before the run's first
    report.** Sending to every connector trigger's source gave a connector that only polls a failed
    report, five tries and five `error` lines for every run. The verbs are asked when the first
    report would go, since that is when they matter and the call waits its turn in the lane like any
    other (6.1). A local folder is asked for each run: its files can change between runs, and a run
    costs far more than one `describe`. An npm connector runs the code of its exact version, which
    never changes once installed, so its answer is kept while the part runs. Only runs of one
    trigger share an npm connector's `describe` under way, since a call shared across triggers waits
    in the first asker's lane, and 6.1 holds a slow call to its own trigger. A failed `describe`
    must neither lose a report the connector could take nor log an error per run, so the reports
    wait through the report's own retry times with no line, and the drop after the last says so once
    per connector. A `sous doctor` run while the `describe` fails shows it as a failed check. The
    part keeps in memory, not in reports.json, which connectors already logged their line. A restart
    then logs one more line for a connector still failing, which costs one line per restart and
    tells the person, who may have restarted to fix it, that it still fails. A trigger that names
    its target is never asked, so a target without `report` shows its errors.
46. **A trigger with `poll` takes no webhook.** A poll and a webhook can name one change by
    different ids. GitHub's poll gives the issue event's id, and its webhook gives the
    `X-GitHub-Delivery` header. A trigger that took both would see one change twice, and its
    duplicate check would not know it, so it could start a second run. Refusing the webhook keeps
    the seen ids of one trigger from one source, and asks no connector to make its two ids agree.
    The part answers such a webhook 404 and logs it `refused`.
47. **ClickUp's poll takes an update as a report's by the task's newest comment.** ClickUp's task
    list names no one who updated a task, so the comments are the only sign. Posting a comment
    moves the task's `date_updated` to about the comment's time, so the check allows 2 seconds
    between them. The poll reads the comments of 50 tasks at most, since ClickUp allows 100 requests
    a minute on most plans and a poll also reads up to 5 pages. An update the check misses reads as
    a person's, and a poll trigger that matches `updated` can then start runs one after another
    (6.5). The webhook names who made each change, and a poll trigger on `opened` or `closed` never
    matches a report's update, so the connector's README sends a person to those.
48. **One function starts every connector program.** `runConnector` in
    `packages/connector/src/run.ts` holds the process rules of 6.1: the process group, the time
    limit, the 8 MB cap, the wait for the pipes after an exit, EPIPE and the environment. It
    answers what happened and never throws. The triggers runner and the kit both call it, so the
    kit checks a program under the same rules sous runs it by. Each caller keeps its own sentences
    and concerns: the runner masks secrets and keeps lanes and limits, and the kit keeps its
    recorded cases. It lives in the connector package, which the triggers part may import, so
    neither part imports the other.

## 13. Build

The order of scope section 13. Everything before the GitHub connector runs on one machine with no
outside service. Each ticket has an implementer and a reviewer who did not write it. Each slice
ends with a QA agent who proves its gates on the running product, with a script under
`docs/proof/triggers/` that reruns with no agent.

| Slice | Tickets | Gates |
|---|---|---|
| 1. The clock pipeline | architecture rows; `from`, `files`, `tags`, `title` in the API; server parts and their timer; the triggers part with the file reader, templates, the filter, the clock, saved deliveries and the delivery log; `sous trigger` | 1, 7 |
| 2. The generic webhook | `/hooks/`, the three proofs, `map`, seen ids, bots | 5, 7 |
| 3. The dispatcher | architecture rows; the package; `queued`; `dispatch.ts` and the three layer fixes; caps | 4, 7 |
| 4. Work items and reports | `@sous-run/connector` with its types and helper; the connector runner with poll, receive and report; the stand-in and its service; items and `busy`; `results`; named secrets; reports; `POST /notifications` | 2, 3, 6, 7 |
| 5. The conformance kit | the kit; `sous connector check`; npm connectors; doctor checks; the stand-in passes the kit | the kit part of part 1 |
| 6. GitHub, then GitLab, ClickUp, Jira, Linear | one package each, with recordings and the kit | live stories |

## 14. Gates

Part 1 runs from `docs/proof/triggers/part-1.sh`, on one machine, with no outside service and no
person. Its workflows are scripts and approvals, so no agent runs. Its remote is a local bare
repository whose default branch is `trunk` and one commit ahead of the project folder.

1. A matching delivery starts one run, from the latest commit of the remote's default branch. The
   proof checks the run's `startCommit` against the remote's `trunk`.
2. The run receives `event.json`, and its report target receives started, then finished with the
   result link.
3. A run that reaches an approval step gives the waiting report and a desktop notification.
4. Five matching deliveries at once run three and queue two, and the two start as slots free.
5. A repeated delivery starts nothing. A delivery from a bot starts nothing. A delivery with a bad
   signature is refused.
6. After the server stops and starts again, a poll picks up what arrived meanwhile, once.
7. The delivery log gives, for each delivery above, the trigger it matched and what happened. The
   proof checks a line for every delivery it sent.

Part 2 is one live story per connector: a ticket gets a label, one run starts, and the ticket
shows started, then finished with the pull request's link. A story runs when its token and a test
place exist, and otherwise waits for the owner, with its steps in `docs/proof/triggers/`.

## 15. State

As of 2026-12-13, on the branch `event-triggers-step-2a-a687b178`. The branch is not merged to
`main`, and no version with triggers is released.

### What is built

1. The clock pipeline. Ticket 1 added the architecture rows of the triggers package. Ticket 2 gave
   a run's start `from`, attached files, `tags` and `title`. Ticket 3 added server parts, hooks,
   the timer, the doctor's checks and `POST /notifications`. Ticket 4 built the triggers part,
   with its file, templates, filter, clock and log. Ticket 5 added `sous trigger`, the part in
   `sous serve`, and the MCP tools.
2. The generic webhook. Ticket 6 added `/hooks/`, the three proofs, `map`, seen ids and bots. Its
   follow-up has the part answer 413 to a body over 1 MB and log it `refused`.
3. The dispatcher. Ticket 7 added the package's architecture rows, ticket 8 the package, and
   ticket 9 the queue in `dispatch.ts`. A fix from slice 3's QA logs and answers `queued` for a
   delivery whose run waits for a slot.
4. Work items and reports. Tickets 10 and 10b built `@sous-run/connector`. Ticket 11a added the
   connector runner and the stand-in, and ticket 11b the poll schedule and `receive`, one call at
   a time per trigger. Ticket 12a added named secrets and a step's results, ticket 12b work
   items, and ticket 13 reports. A fix from slice 4's QA sends `started` from the start's answer.
5. The kit. Ticket 14 built the kit, ticket 14b `sous connector check` through the server, and
   ticket 15 npm connectors and the doctor's connector checks. A trigger with no `report` key
   reports only to a connector whose `describe` lists `report` (choice 45). Two fixes from slice
   5's QA have check 7's body rule hold for a poll case too, and have `sous trigger list` give an
   address to a connector trigger without `poll`.
6. The connectors. `@sous-run/connector-github`, `-gitlab`, `-clickup`, `-jira` and `-linear`
   each poll, receive and report, and pass the kit on their recordings.
7. The last fixes. Each connector reads its version from its `package.json`, and the cli's tests
   read this sous's version, so a release's new version passes them. All five connectors give
   `unassigned`, and a reassignment as `assigned` and `unassigned`. Two fact-checks read the docs
   against the code, and the false statements they found are fixed.

### The gates

Each script ran twice, and each run has its log beside it, the second with `-pass-2` in its name.
`part-1.sh` ran a third time at the final head, with `-final` in its logs' names.

| Gate | Proof under `docs/proof/triggers/` | Result |
|---|---|---|
| 1 and 7, the clock | `slice-1/gate-1-clock.sh` | Passed, 48 checks each time. |
| 5 and 7, the generic webhook | `slice-2/gate-5-webhook.sh`, `slice-2/gate-7-webhook.sh` | Passed, 148 checks each time. |
| 4 and 7, the queue | `slice-3/gate-4-queue.sh` | Passed, 150 checks each time. |
| 2, 3, 5, 6 and 7, the stand-in | `slice-4/gate-2-3-6-standin.sh` | Passed, 188 checks each time. |
| The kit part of part 1 | `slice-5/kit.sh` | Passed at edcc285a, 203 checks each time. At 768521d0 it failed 3 of them, since the case `linear-poll-no-body` passed the kit. The fix of check 7 is merged. |
| Part 1, gates 1 to 7 and the kit | `part-1.sh`, logs `part-1.log`, `part-1-pass-2.log` and `part-1/` | Passed at edcc285a, each time with no failed check. Gate 1 had 47 checks, gate 2 28, gate 3 17, gate 4 49, gate 5 55, gate 6 39, gate 7 231 and the kit 204, with 151 more beside the gates. |
| Part 1 at the final head | `part-1.sh`, logs `part-1-final.log` and `part-1/*-final*` | Passed at 31ebbeb0 with no failed check, with the same count for each gate as at edcc285a. The kit's 204 are the 203 checks of `kit.sh` and part 1's check that it exits 0. |
| Part 2, GitHub | `live-github.md`, `live-github-part-a.sh` | Part A, by polling, passed against real GitHub on 2026-12-13 at 768521d0, 79 checks each time, and again at 8f950090 (`live-github-part-a-final.log`). Part B, by webhook, waits for the owner and a public address. |
| Part 2, GitLab | `live-gitlab.md` | Waits for the owner, a token and a test project. |
| Part 2, ClickUp | `live-clickup.md` | Waits for the owner, a token and a test workspace. |
| Part 2, Jira | `live-jira.md` | Waits for the owner, a site and a token. |
| Part 2, Linear | `live-linear.md` | Waits for the owner, a key and a test team. |

### What is left

- The owner runs GitHub's part B and the GitLab, ClickUp, Jira and Linear stories. The owner also
  deletes the GitHub story's repository, which its token cannot delete.
- Nothing trims `log.jsonl` (section 11), which matters once a trigger's address is public.
- Ten packages have no version on npm yet, and trusted publishing cannot publish a first
  version. `CONTRIBUTING.md` names the owner's step.
