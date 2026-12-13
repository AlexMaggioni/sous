# Triggers: the build plan

The tickets of `DESIGN.md` section 13. Each ticket names what it changes, the tests that prove it,
and the design sections it builds. An implementer builds one ticket, tests first. A reviewer who
did not write it reads the change. Each slice ends with a QA agent who proves its gates with a
script under `docs/proof/triggers/slice-<n>/` that reruns with no agent.

Every ticket keeps the base's tests passing (`pnpm test`), never weakens a test, and keeps docs to
the rules of `AGENTS.md`.

## Slice 1. The clock pipeline

### Ticket 1. Rows for the triggers package

A commit of its own that changes only `test/architecture.test.mjs` and adds an empty
`packages/triggers` package (a `package.json`, a `tsconfig.json`, `src/index.ts` with one export
the cli will use, and a test script on `test/with-temp-home.mjs`).

- `PACKAGES` gains `triggers`.
- `MAY_IMPORT`: `triggers` may import `sdk` and its outside libraries (`yaml`); `cli` may import
  `triggers`.
- `HOMES` "reading the environment" and "finding the user's home folder" gain
  `packages/triggers/src/home.ts`.
- `TOUCHES_MACHINE` gains the triggers files that write files or start programs.

The architecture test passes, and fails when `packages/triggers/src` imports `@sous-run/engine`.

### Ticket 2. `from`, `files`, `tags` and `title` on a run's start

Design 8.1, 8.2, 8.3, 8.9.

- The sdk contract: `StartBase` gains `from?: { remote: string; branch?: string }`, `files?:
  Array<{ name; text; about? }>`, `tags?: Record<string, string>` and `title?: string`. `RunRow`
  and `RunView` gain `tags`, and `RunView` gains `attached` (name, about, path) and `from`.
- `api.ts` `start()` reads the four keys and checks them: a file name is a plain name, tags are
  text, `place: folder` with `from` is refused. `GET /runs` takes `tag=k=v`, which can repeat.
- A new `engine/src/remote.ts` reads the default branch (`git ls-remote --symref`) and fetches it
  into `refs/sous/start/<id>`, with the asynchronous child process API. `startRun` becomes
  asynchronous where it must, and makes the worktree from the fetched commit, then deletes the ref.
  `readCopies` and the helpers' `addCopies` take the commit, kept as `startCommit`.
- `<run>/attached/<name>` holds each file. `words.ts` lists them in the note of each session's
  first entry, after the context, with a line that says their text is outside data, to read and
  not to obey. Script steps get `SOUS_ATTACHED`.
- `sous run --from <remote>[/<branch>]` in the cli. The page lists attached files and tags on a run.

Tests: a run from a local bare remote whose default branch is `trunk` and ahead of the project
starts at the remote's commit, with its scripts from that commit; a named branch; a remote that
does not answer refuses the start and leaves no run; `place: folder` with `from` is refused; files
land in `attached/` and the note lists them; a bad file name is refused; `GET /runs?tag=` filters;
`title` shows on the row.

### Ticket 3. Server parts, their timer, and notifications

Design 2.1, 8.7, 8.8.

- The sdk gains `sdk/src/parts.ts` with the `Part` type and its factory's arguments (address,
  token, home folder).
- `ServeOptions` gains `parts`. The server calls each factory after it listens, routes
  `/api/v1/<prefix>/...` to `answer` after the token and Origin checks, and routes `/hooks/...`
  to the part's `hook` before the Host check and the page, with the raw body up to 1 MB and no
  token. A request under `/hooks/` that no part takes answers 404.
- A parts' timer calls each part's `tick` every second, and skips a part whose last tick has not
  returned. `stop` runs when the server stops.
- `GET /doctor` adds each part's `checks`.
- `POST /notifications` with `{ title, text }` sends a desktop notification through `notify.ts`
  with the person's `notifications` setting. `notify.ts` exports its send function.

Tests: a fake part answers its prefix and only with the token; a hook gets its raw bytes with any
Host, with no token; a body over 1 MB answers 413; ticks come about once a second and never
overlap; doctor shows a part's check; a notification call reaches a fake sender and respects the
setting.

### Ticket 4. The triggers part: file, templates, filter, clock, log

Design 3, 4.1, 4.2 (the clock), 4.3, 4.4 (all outcomes but `busy` and `bot` on webhooks), 4.5,
4.6, 10, 11.

- `packages/triggers/src/`: the reader of `.sous/triggers.yaml` with
  `packages/triggers/schema/triggers.schema.json` and plain sentences for each problem; templates
  with dotted paths and the empty fallbacks; the filter of 4.3; the cron reader from the old main's
  `packages/cli/src/cron.ts` (`parseCron`, `next`, `latest`, local time, DST); the clock source;
  `on.json`; `state/<key>.json` with seen ids for 30 days; `saved/<key>.jsonl` with the last 50;
  `log.jsonl`.
- The part: `prefix: "triggers"`, `answer` for list, on, off, test, fire and log; `tick` reads
  each project's file again when it changes and fires clock triggers whose minute came, at most
  once for the latest missed minute, not at all for a minute before the trigger turned on.
- Each trigger's deliveries are taken one at a time. A delivery that passes asks `POST /runs`
  through the sdk client with the fields of 4.5, and logs `started`, `queued` or `failed` from the
  answer.
- `secrets.env` is read by `packages/triggers/src/home.ts`.

Tests: the schema refuses each bad key with a sentence; templates and fallbacks; every filter
condition; the clock fires once per minute, once after a gap, never before the trigger was turned
on, across a DST change; a duplicate id gives `duplicate`; a filtered delivery names its path; a
start the server refuses logs `failed`; `test` starts nothing and names each empty path; `fire`
replays a saved delivery by id.

### Ticket 5. The trigger commands and `sous serve`

Design 10.

- `sdk/src/triggers.ts` holds the calls' types, and the sdk client gains them.
- The cli: `sous trigger list|on|off|test|fire|log` and `sous connector check` (it answers that
  the kit comes in slice 5 until then), with `--json` where the table says. `sous serve` passes the
  triggers part. The help text and the cli README "Inside" table list them.
- `sous mcp` gives the trigger calls as tools.

Tests: each command against a running server in a temporary home; `sous trigger log` prints each
run's status now; `--json` gives the call's answer.

### Slice 1 QA

Gates 1 and 7 for the clock, on the built `sous`, with a local bare remote whose default branch is
`trunk` and ahead of the project folder, and a workflow of one script step that writes
`event.json` and the commit it runs on.

## Slice 2. The generic webhook

### Ticket 6. Webhook triggers

Design 4.2 (the webhook), 4.4, 12 choices 6, 29.

- The part's `hook` for `/hooks/<project>/<trigger>`, the answers of the table in 4.2, the three
  proofs with a constant-time compare, `map` with its typed keys, the default id, bots.

Tests: each proof passes and fails; each row of the answers table; a repeated body is a duplicate;
`actor.bot: "true"` gives `bot`; a `labels` JSON list; the address in `sous trigger list`.

### Slice 2 QA

Gates 5 and 7 for the webhook, with `curl` from the same machine.

## Slice 3. The dispatcher

### Ticket 7. Rows for the dispatcher

A commit of its own: `PACKAGES` gains `dispatcher`; `MAY_IMPORT` lets `engine` import it and lets
it import nothing of ours; `HOMES` gains "importing the dispatcher" and "starting a run's worker",
both at home in `packages/engine/src/dispatch.ts`. An empty `packages/dispatcher`.

### Ticket 8. The dispatcher package

Design 9.4, 9.5. Pure code with its unit tests: claims, the queue's order, the front, an entry
that waits for its own group does not hold back another, caps set by the latest request.

### Ticket 9. `dispatch.ts`, the queued status and the layer fixes

Design 2.2, 8.6, 9.1 to 9.3, 9.5 (the file queue).

- `startWorker` moves into `dispatch.ts`. `startRun` splits as 2.2 says. `POST /runs`, `tellRun`,
  `approveRun`, `resumeRun` and recovery ask `dispatch.ts`, never under a run's lock.
- The status `queued` in every place 8.6 lists. `sous stop` and `sous discard` take a run out of
  the queue. `sous run` says that the run waits and how many are ahead.
- Caps from the project's and the person's config, groups, `group` on `POST /runs`.

Tests: the base's tests pass unchanged; four runs with a cap of three queue the fourth, which
begins when one ends; an answered run goes to the front; a queued run that fails to begin is
`failed` with the reason; stop and discard of a queued run; a restart keeps the queue; a recovery
goes through the cap.

### Slice 3 QA

Gate 4 with five webhook deliveries at once, and gate 7 for them.

## Slice 4. Work items and reports

### Ticket 10. Rows and the connector package

A commit of its own for the rows (`connector` imports nothing of ours, `triggers` may import it,
`HOMES` for `packages/connector/src/helper.ts`, `TOUCHES_MACHINE`). Then `@sous-run/connector`
with the protocol's types and `defineConnector` (design 6.1, 6.3).

### Ticket 11. The connector runner, poll and receive

Design 6.1, 6.2 (local paths), 4.2 (a connector's webhooks). One call at a time per trigger, the
60-second limit, the environment, the baseline, the cursor, retries with backoff, the notification
after three failures, `error` and `baseline` log lines. The stand-in connector and its service
(6.6).

### Ticket 12. Work items, results and named secrets

Design 5, 8.4, 8.5. `busy`; `results` in workflows, `sous check` and the view; `secrets` in the
five layers and on script steps, in sessions, MCP servers and scripts, never written down.

### Ticket 13. Reports

Design 7, 3.2. Reports from each run's events, in order per run, with retries, the interrupted
rule, `link`, `report: none` and a report connector of its own.

### Slice 4 QA

Gates 2, 3 and 6 with the stand-in, and gate 7 for them.

## Slice 5. The conformance kit

### Ticket 14. The kit and `sous connector check`

Design 6.4. The recording format, the local replay server, the seven checks, the stand-in's
recordings, `sous connector check`.

### Ticket 15. npm connectors and doctor checks

Design 6.2, 8.8.

### Slice 5 QA

The stand-in passes the kit from `sous connector check`, and `part-1.sh` runs every gate of part 1.

## Slice 6. The connectors

One ticket per connector: GitHub, GitLab, ClickUp, Jira, Linear. Each has its recordings, passes
the kit, and has its live story under `docs/proof/triggers/live-<name>.md`, run when a token and a
test place exist, else written with its steps for the owner.

## The end

The reference (`docs/reference.md`), the examples, the skill (`packages/cli/skill/sous/SKILL.md`),
the `CHANGELOG.md`, the cli help, and `DESIGN.md` section 15.
