# @sous-run/triggers

The triggers part of `sous serve`. It reads each project's `.sous/triggers.yaml`, fires the clock
triggers that are on, polls the connector triggers that are on, and asks the server for a run with
`POST /runs`, as any client would. It
reaches the engine only through the server's API. `docs/features/triggers/DESIGN.md` describes
triggers.

`triggersPart()` gives the part's factory. Its calls live under `/api/v1/triggers`: the list,
`on`, `off`, `test`, `fire` and `log`. Its hook takes a webhook trigger's POST at
`/hooks/<project>/<trigger>`. The server calls its `tick` every second and its `checks` from
`sous doctor`. Each run a trigger started is followed, and its reports go to a connector.

## What each file holds

| File | What it holds |
|---|---|
| `src/index.ts` | `triggersPart(options)`, the part's factory. A test may give it a clock and the lanes. |
| `src/part.ts` | The part: its hook, its tick, its doctor checks and its stop. |
| `src/hook.ts` | The hook under `/hooks/`: the trigger an address names, and each answer with its log line. |
| `src/webhook.ts` | A webhook's proof by bearer, token or signature, and the delivery its `map` fills. |
| `src/reports.ts` | The runs the triggers started: their events read into reports, sent in order and tried again. |
| `src/report-verbs.ts` | Whether the connector of a trigger with no `report` key reports, from its `describe`, before a run's first report. |
| `src/calls.ts` | The calls under `/triggers`, and the delivery a test or a fire names. `on` installs the npm connectors its triggers run. |
| `src/doctor.ts` | The doctor's checks of a trigger that is on: each connector it runs answers `describe` within 10 seconds, and each secret its file names is in `secrets.env`. |
| `src/connector-entry.ts` | The entry of a connector: a local folder's, or an installed npm package's. |
| `src/install.ts` | The install of an npm connector, with `npm install --ignore-scripts` into a temporary folder renamed into place. |
| `src/runner.ts` | One call of a connector program, and one call at a time per key. |
| `src/file.ts` | The reader of `.sous/triggers.yaml`, with one sentence per problem. |
| `src/projects.ts` | A project's real path, and its trigger file read again when it changes. |
| `src/clock.ts` | The minute a clock trigger fires at, and its `tick` delivery. |
| `src/poll.ts` | A connector trigger's polls: when they come due, the baseline, the cursor, retries and the notification. |
| `src/receive.ts` | A connector trigger's webhooks: receive and its deliveries in the trigger's lane, and each answer. |
| `src/runner.ts` | One call of a connector program, its environment, and one call at a time per trigger. |
| `src/connector-entry.ts` | The entry file of the connector a trigger names. |
| `src/cron.ts` | The five-field cron reader, in the machine's time zone. |
| `src/filter.ts` | The `when` conditions, and the first path that does not hold. |
| `src/template.ts` | `{{ path }}` templates, and the paths that were empty. |
| `src/request.ts` | The `POST /runs` request a delivery makes. |
| `src/pipeline.ts` | The checks a delivery goes through, the run request, and the log line. |
| `src/items.ts` | Work items: whether an item is busy, the runs each started, and the items dropped after 30 days. |
| `src/store.ts` | The files under `~/.sous/triggers/`, each written whole and renamed. |
| `src/home.ts` | The paths of those files, a project's hash, a trigger's key, the server's environment, and the secrets of `secrets.env`. |
| `schema/triggers.schema.json` | The JSON schema of `.sous/triggers.yaml`, for editors. |

## Files in the sous home

A trigger's key is the first 8 hex characters of the SHA-256 of its project's real path, a dash,
and its name.

| File | What it holds |
|---|---|
| `triggers/on.json` | The triggers that are on: project, name, and when it was turned on. |
| `triggers/state/<key>.json` | The ids of the deliveries that passed the bot, duplicate, filter and busy checks in the last 30 days (none for a clock), the clock's last minute, the problem once logged, the connector's cursor with what it belongs to, and the polls that failed in a row since the trigger turned on. |
| `triggers/saved/<key>.jsonl` | The trigger's last 50 deliveries, whole. |
| `triggers/items.json` | By trigger key, each item a run was made for, with each run's id and when its run request answered. An item whose runs all ended is dropped 30 days after its latest run. |
| `triggers/reports.json` | Each run the part follows: its trigger, delivery and report target, the count of its events read, the reports still to send, and `ask` while its connector's `describe` is still to be asked before the first report (a trigger with no `report` key). A file that does not read becomes `reports.json.damaged`. |
| `triggers/log.jsonl` | One line per delivery, with its outcome and run, one per problem, one per webhook refused, one per failed report, and one when a connector's `describe` failed at every try of a run's first report. |
| `secrets.env` | The named secrets a webhook's proof uses, one `NAME=value` per line. The part reads it and never writes it. |
| `connectors/<name>@<version>/` | An npm connector that `sous trigger on` installed, in its `node_modules`. A scoped name keeps its scope, with a `+` for its slash: `@acme+example@1.2.3`. |
