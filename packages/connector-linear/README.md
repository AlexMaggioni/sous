# @sous-run/connector-linear

The sous connector for Linear issues. It polls a team's issues with their history and comments,
reads Linear's Issue and Comment webhooks, and posts a run's reports as comments on the issue. sous
runs it as a separate program, `node dist/main.js <verb>`, through the protocol of
[`@sous-run/connector`](../connector/README.md).

## A trigger

```yaml
triggers:
  linear-labeled:
    connector: "@sous-run/connector-linear@0.2.0"
    settings:
      team: ENG
    secrets: [LINEAR_API_KEY]
    poll: 1m
    when:
      kind: labeled
      fields.label: sous
    workflow: implement-ticket
    inputs:
      ticket: "{{ item }}"
      title: "{{ title }}"
    report:
      to: source
      link: pr_url
```

`~/.sous/secrets.env` holds the key, one line:

```
LINEAR_API_KEY=lin_api_...
```

A personal API key comes from Linear's [Security & access](https://linear.app/settings/account/security)
settings. It acts as you: polls read what you can see, and reports comment as you.

## Settings

| Setting | What it takes | Left out |
|---|---|---|
| `team` | The key of the team to watch, such as `ENG`. Poll needs it. On webhooks, it drops events on other teams' issues. | poll refuses with a sentence; webhooks keep every team |
| `user` | The id of a Linear user that is sous's own machine account. That user's events are a bot's, on poll and on webhooks (see Bots). Leave it out when the API key is your own. | only Linear's bots and marked comments are a bot's |
| `api` | The address of Linear's API. The conformance kit sets it to its replay server. | `https://api.linear.app` |

Every request is `POST <api>/graphql`, with the key as `Authorization: <key>`.

## Secrets per verb

| Verb | Secret |
|---|---|
| poll | `LINEAR_API_KEY` |
| receive | `LINEAR_WEBHOOK_SECRET`, the webhook's signing secret |
| report | `LINEAR_API_KEY` |

Each verb gets its own secrets only. A trigger that receives webhooks and reports lists both:
`secrets: [LINEAR_WEBHOOK_SECRET, LINEAR_API_KEY]`.

## Poll

The cursor is a time, the latest `updatedAt` or `createdAt` the connector has read.

The first poll, with no cursor, is the baseline. It reads the team's latest updated issue and its
latest comment, answers no deliveries, and gives the later of the two times as the cursor, or
`1970-01-01T00:00:00.000Z` for a team with nothing yet. Turning a trigger on never starts a run for
old work.

Each later poll makes two lists, each newest first:

1. The team's issues updated after the cursor (`issues` with `updatedAt: { gt: <cursor> }`, ordered
   by `updatedAt`), each with the 50 newest entries of its history (`Issue.history`, Linear's
   `IssueHistory`).
2. The comments created after the cursor on the team's issues (`comments` with
   `createdAt: { gt: <cursor> }`).

Each list asks 50 records a page and stops at a record at or before the cursor, at its last page,
or after 5 pages. The deliveries come back oldest first, and the new cursor is the latest time the
poll read.

The caps have a cost. A poll reads at most 250 issues and 250 comments. When more changed since the
last poll, the oldest of them are skipped, since the cursor moves past them. An issue with more than
50 history entries since the last poll loses the oldest ones the same way. A poll every minute or
so stays well inside both caps.

| Kind | From | Id | Actor | Fields |
|---|---|---|---|---|
| `opened` | an issue created after the cursor | `<issue id>:opened` | the creator | `state` |
| `labeled` | a history entry's `addedLabels`, one per label | `<entry id>:labeled:<label id>` | the entry's actor | `label`, `state` |
| `unlabeled` | a history entry's `removedLabels`, one per label | `<entry id>:unlabeled:<label id>` | the entry's actor | `label`, `state` |
| `assigned` | a history entry with `toAssignee` | `<entry id>:assigned` | the entry's actor | `assignee` (the name), `state` |
| `closed` | a history entry whose `toState` is of type `completed` or `canceled` | `<entry id>:closed` | the entry's actor | `state` |
| `reopened` | a history entry whose `fromState` is completed or canceled and whose `toState` is not | `<entry id>:reopened` | the entry's actor | `state` |
| `updated` | any other move of state, and an entry that gives no kind above, such as a new title | `<entry id>:updated` | the entry's actor | `state` |
| `commented` | a comment created after the cursor | `<comment id>:commented` | the comment's author | `comment`, `state` |

`state` is the name of the issue's current workflow state, such as `In Progress`. One history
entry can give several deliveries, such as a label and an assignee changed at once.

Every delivery has `source: linear`, `item: linear:<identifier>` such as `linear:ENG-12`, the
issue's `title`, its labels' names in `labels`, and `at`, Linear's own time of the event. For an
issue event, `body` is the issue's description and `link` the issue's address. For a comment,
`body` is the comment's text and `link` the comment's address. `raw` is the record the delivery
came from: the issue without its history for `opened`, the history entry, or the comment with its
issue.

## Webhooks

A trigger without `poll` receives webhooks. Linear signs each one with `Linear-Signature`, the hex
HMAC-SHA256 of the raw body keyed by the webhook's signing secret. receive computes it with
`LINEAR_WEBHOOK_SECRET` and compares it in constant time. A missing, malformed or wrong signature,
or a body that is not JSON, is refused.

The connector does not refuse an old `webhookTimestamp`, though Linear's docs suggest refusing one
older than a minute. The conformance kit replays recorded bodies, and sous already drops a delivery
whose id it has seen, so a replayed webhook starts nothing.

| Kind | From | Id | Fields |
|---|---|---|---|
| `opened` | Issue `create` | `<issue id>:opened`, as a poll gives it | `state` |
| `labeled` | Issue `update` whose `updatedFrom.labelIds` lacks a label the issue has | `<issue id>:labeled:<label id>:<updatedAt>` | `label`, `state` |
| `unlabeled` | Issue `update` whose `updatedFrom.labelIds` has a label the issue lost | `<issue id>:unlabeled:<label id>:<updatedAt>` | `label` (the label's id), `state` |
| `assigned` | Issue `update` with `updatedFrom.assigneeId` and an assignee now | `<issue id>:assigned:<user id>:<updatedAt>` | `assignee`, `state` |
| `closed` | Issue `update` with `updatedFrom.stateId`, now completed or canceled | `<issue id>:closed:<state id>:<updatedAt>` | `state` |
| `reopened` | Issue `update` with `updatedFrom.stateId`, out of a completed or canceled state | `<issue id>:reopened:<state id>:<updatedAt>` | `state` |
| `updated` | Issue `update` that changes another state, removes the assignee, or changes the title, description, priority, estimate, due date, project, milestone, cycle, parent or team | `<issue id>:updated:<updatedAt>` | `state` |
| `commented` | Comment `create` | `<comment id>:commented`, as a poll gives it | `comment` |

A webhook names a removed label's id only, so `fields.label` of an `unlabeled` webhook is the
label's id, not its name. Filter on `labels` to test what the issue still has.

A webhook's `at` is the payload's `createdAt`, and `raw` is the whole payload. A comment's item
comes from its issue's identifier, or else from the payload's `url`. Linear's own history entries
have their own ids, so a change seen by both a poll and a webhook has two ids, except `opened` and
`commented`. A trigger should use one or the other.

Any other webhook, such as an issue removed, a label created or a change of sort order, is accepted
with no deliveries.

### Setting up the webhook

A workspace admin creates it in Linear's [API settings](https://linear.app/settings/api), under
Webhooks.

1. The URL is the sous server's public address followed by the trigger's path, which
   `sous trigger list` prints.
2. Choose the data change events Issues and Comments, and the team or all public teams.
3. Copy the signing secret from the webhook's page into `~/.sous/secrets.env` as
   `LINEAR_WEBHOOK_SECRET`.

## Reports

report posts the text, then a blank line and the link when there is one, then a blank line and the
mark `Reported by sous.`, as a comment on the issue, with the `commentCreate` mutation. Linear takes the identifier, such as `ENG-12`, as the issue id.
An item that is not `linear:<identifier>`, or a report with no item, is an error with a sentence and
sends nothing. Linear's refusal, a failed `commentCreate`, or an address that answers nothing is an
error that names what went wrong.

## Bots

A delivery from a bot has `actor.bot: true`, and sous starts no run for it. That is how a run's own
report comment starts nothing. A delivery is a bot's in three cases, and only these:

- Linear flags the account. A change Linear credits to a bot (`botActor`: an integration, an
  OAuth app, a workflow or an AI) is a bot's, named by the bot's name or else its type. So is a
  user with `app: true`, and a webhook actor whose type is not `user`, such as an OAuth client or
  an integration.
- The comment carries the report's mark. Every report comment ends with the line
  `Reported by sous.`, after a blank line. A comment whose last line is that mark is a bot's, on
  poll and on webhooks. A comment that only quotes the words elsewhere is not.
- `settings.user` names the account. Set it when sous has a Linear machine account of its own.
  To find that account's id, ask Linear once with that account's key:

  ```sh
  curl -s https://api.linear.app/graphql -H "Authorization: $LINEAR_API_KEY" \
    -H "content-type: application/json" -d '{"query":"{ viewer { id } }"}'
  ```

The API key's own user is a person. The connector never asks Linear who the key belongs to. On one
person's machine the key is often your own, and your own label must start a run.

The mark is a visible line because Linear has no hidden place for it. Linear keeps a comment as its
own rich text and converts the Markdown it receives into it. Its
[editor documentation](https://linear.app/docs/editor) lists the Markdown it supports, and raw HTML
is not in the list, so an HTML comment such as `<!-- sous -->` may be dropped or shown as text.
`CommentCreateInput` has no field for hidden data either.

## Recordings

`recordings/` holds the cases of the conformance kit (design section 6.4): a baseline poll, a poll
from a cursor that gives each kind, a restart from that poll's cursor, one webhook per kind, and a
report with its request body. Every request is `POST /graphql`, so the replay server answers them
in order. The response bodies follow Linear's documented shapes, kept short.

## Linear's documentation

The shapes came from these pages:

- [Webhooks](https://linear.app/developers/webhooks): the `Linear-Signature` header, the payload's
  fields (`action`, `actor`, `createdAt`, `data`, `type`, `updatedFrom`, `url`,
  `webhookTimestamp`), and the example Comment payload.
- [GraphQL](https://linear.app/developers/graphql): the endpoint, personal API keys and the
  `Authorization: <key>` header.
- [Pagination](https://linear.app/developers/pagination): `first`, `after`, `pageInfo`, newest
  first, and `orderBy: updatedAt`.
- [Filtering](https://linear.app/developers/filtering): `filter` with a date comparator such as
  `{ gt: <time> }`, and filters on related records such as an issue's team.
- The schema reference, at
  [Apollo Studio](https://studio.apollographql.com/public/Linear-API/variant/current/schema/reference):
  `Issue`, `IssueHistory`, `Comment`, `User` (`app`, `isMe`), `ActorBot`, `WorkflowState`,
  `IssueFilter`, `CommentFilter`, `DateComparator`, `CommentCreateInput` and `commentCreate`.
- The SDK's schema file,
  [schema.graphql](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql):
  `EntityWebhookPayload`, `IssueWebhookPayload`, `CommentWebhookPayload`,
  `UserActorWebhookPayload`, `OauthClientActorWebhookPayload` and
  `IntegrationActorWebhookPayload`.
