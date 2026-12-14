# @sous-run/triggers

The triggers part of `sous serve`. It reads each project's `.sous/triggers.yaml`, fires the clock
triggers that are on, polls the connector triggers that are on, and asks the server for a run with
`POST /runs`, as any client would. It reaches the engine only through the server's API.
`docs/features/triggers/DESIGN.md` describes triggers.

`triggersPart()` gives the part's factory. Its calls live under `/api/v1/triggers`: the list,
`on`, `off`, `test`, `fire`, `log` and `check-connector`. Its hook takes a webhook's POST at
`/hooks/<project>/<trigger>`, for a webhook trigger or a connector trigger without `poll`. The
server calls its `tick` every second and its `checks` from `sous doctor`. The part follows each
run a trigger started and sends the run's reports to the trigger's report target. A trigger with
`report: none` has none. A clock or webhook trigger with no `report` key has none either. A
connector trigger with no `report` key reports to its source only when the source's connector
answers `describe` with a report verb.

## What each file holds

| File | What it holds |
|---|---|
| `src/index.ts` | `triggersPart(options)`, the part's factory. A test may give it a clock, its time limits and the lanes. |
| `src/part.ts` | The part: its hook, its tick, its doctor checks and its stop. |
| `src/hook.ts` | The hook under `/hooks/`: the trigger an address names, and each answer with its log line. |
| `src/webhook.ts` | A webhook's proof by bearer, token or signature, and the delivery its `map` fills. |
| `src/receive.ts` | A connector trigger's webhooks: receive and its deliveries in the trigger's lane, and each answer. |
| `src/poll.ts` | A connector trigger's polls: when they come due, the baseline, the cursor, retries and the notification. |
| `src/reports.ts` | The runs the triggers started: their events read into reports, sent in order and tried again. |
| `src/report-verbs.ts` | Whether the connector of a trigger with no `report` key reports, from its `describe`, before a run's first report. |
| `src/calls.ts` | The calls under `/api/v1/triggers`, and the delivery a test or a fire names. `on` installs the npm connectors its triggers run. |
| `src/doctor.ts` | The doctor's checks of a trigger that is on: each connector it runs answers `describe` within 10 seconds, and each secret its file names is in `secrets.env`. |
| `src/connector-entry.ts` | The entry file of the connector a trigger names: a local folder's, or an installed npm package's. |
| `src/install.ts` | The install of an npm connector, with `npm install --ignore-scripts` into a temporary folder renamed into place. |
| `src/runner.ts` | One call of a connector program, its environment, and the lanes that keep one call at a time per trigger. |
| `src/file.ts` | The reader of `.sous/triggers.yaml`, with one sentence per problem. |
| `src/projects.ts` | A project's real path, and its trigger file read again when it changes. |
| `src/clock.ts` | The minute a clock trigger fires at, and its `tick` delivery. |
| `src/cron.ts` | The five-field cron reader, in the machine's time zone. |
| `src/filter.ts` | The `when` conditions, and the first path that does not hold. |
| `src/template.ts` | `{{ path }}` templates, and the paths that were empty. |
| `src/request.ts` | The `POST /runs` request a delivery makes. |
| `src/pipeline.ts` | The checks a delivery goes through, the run request, and the log line. |
| `src/items.ts` | Work items: whether an item is busy, the runs each started, and the items dropped after 30 days. |
| `src/store.ts` | The files under `~/.sous/triggers/`. Each is written whole and renamed, except the log, which only grows. |
| `src/home.ts` | The paths of those files, a project's hash, a trigger's key, the server's environment, and the secrets of `secrets.env`. |
| `schema/triggers.schema.json` | The JSON schema of `.sous/triggers.yaml`, for editors. |

## Files in the sous home

A trigger's key is the first 8 hex characters of the SHA-256 of its project's real path, a dash,
and its name.

| File | What it holds |
|---|---|
| `triggers/on.json` | The triggers that are on: project, name, and when it was turned on. |
| `triggers/state/<key>.json` | The ids of the deliveries that passed the bot, duplicate, filter and busy checks in the last 30 days (none for a clock), the clock's last minute, the problem once logged, the connector's cursor with what it belongs to, the polls that failed in a row since the trigger turned on, and whether the part sent its notification for them. |
| `triggers/saved/<key>.jsonl` | The trigger's last 50 deliveries, whole. |
| `triggers/items.json` | By trigger key, each item a run was made for, with each run's id and when its run request answered. An item whose runs all ended is dropped 30 days after its latest run. |
| `triggers/reports.json` | Each run the part follows: its trigger, delivery and report target, the count of its events read, the reports still to send, and `ask` while its connector's `describe` is still to be asked before the first report (a trigger with no `report` key). A file that does not read becomes `reports.json.damaged`. |
| `triggers/log.jsonl` | One line per delivery, with its outcome and run. Other lines have no delivery: a problem of the trigger file or of a connector's folder, a webhook refused or not taken, a poll that failed, a first poll's baseline, a failed report, a connector's `describe` that failed at every try of a run's first report, and a `reports.json` that does not read. |
| `secrets.env` | The named secrets, one `NAME=value` per line: the secret a webhook's proof names, the `secrets` of a connector trigger, and the `secrets` of a `report` to another connector. The part reads it and never writes it. |
| `connectors/<name>@<version>/` | An npm connector that `sous trigger on` installed, in its `node_modules`. A scoped name keeps its scope, with a `+` for its slash: `@acme+example@1.2.3`. |
