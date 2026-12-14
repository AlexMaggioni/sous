# @sous-run/connector-linear

The sous connector for Linear issues. It polls a team's issues with their history and comments,
reads Linear's Issue and Comment webhooks, and posts a run's reports as comments on the issue. sous
runs it as a separate program, `node dist/main.js <verb>`, through the protocol of
[`@sous-run/connector`](../connector/README.md).

## A trigger

```yaml
triggers:
  linear-labeled:
    connector: "@sous-run/connector-linear@0.4.0"
    settings:
      team: ENG
    secrets: [LINEAR_API_KEY]
    poll: 1m
    when:
      kind: labeled
      fields.label: sous
    workflow: implement-ticket
    inputs:
      ticket: "{{ link }}"
```

`implement-ticket` is the workflow of
[`examples/implement-ticket`](../../examples/implement-ticket/README.md), which takes the issue's
address as `ticket`. The trigger has no `report` key, so its reports go to its source, and the
connector posts them as comments on the issue.

`~/.sous/secrets.env` holds the key, one line:

```
LINEAR_API_KEY=lin_api_...
```

A personal API key comes from Linear's
[Security & access](https://linear.app/settings/account/security) settings. It acts as you: polls
read what you can see, and reports comment as you.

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

The cursor is a time: the poll has given every event up to it. When a poll stops at a cap, the
cursor is a small JSON object instead, with where each list goes on.

Each poll first asks for the team's latest updated issue and its latest comment. The later of the
two times is the poll's upper time. The poll gives only events at or before it, and it becomes the
next cursor. A change made while the poll reads its pages is newer than the upper time, so the next
poll gives it.

The first poll, with no cursor, is the baseline. It answers no deliveries and gives the upper time
as the cursor, or `1970-01-01T00:00:00.000Z` for a team with nothing yet. Turning a trigger on never
starts a run for old work.

Each later poll reads up to two lists, each oldest first, and the names of labels between them. It
reads a list only when that list's own latest time is past its place in the cursor, so a new comment
alone reads no issues and a new label alone reads no comments:

1. The team's issues updated after the cursor (`issues` with `updatedAt: { gt: <cursor> }`, ordered
   by `updatedAt`), each with its labels and the 20 newest entries of its history (`Issue.history`,
   Linear's `IssueHistory`). When an issue has more new entries than that, the poll reads 50 more a
   page, up to 5 pages, until it reaches the cursor.
2. The names of labels an entry adds or removes that its issue no longer has, in one request per
   250 ids (`issueLabels` with `id: { in: [...] }`). An entry names its labels by id alone.
3. The comments created after the cursor and at or before the upper time on the team's issues
   (`comments` with `createdAt: { gt: <cursor>, lte: <upper time> }`).

The issues come 10 a page and the comments 50 a page. Each list goes on while Linear's
`pageInfo.hasPreviousPage` says more records come, up to 5 pages, so one poll reads at most 50
issues and 250 comments. A list that reaches the cap stops there, and the next poll goes on from the
last record it read, or from the upper time when that record changed after it. The poll reads that
time again, and sous drops the events it already had by their ids. A busy team takes a few polls to
catch up, and no issue or comment is skipped.

One limit stays. A poll reads at most 270 history entries of one issue, the newest ones. An issue
with more entries than that since the last poll loses the older ones, and the poll writes a line
to stderr that names the issue. A poll every minute or so keeps far from it.

The pages are small because Linear refuses a query over 10,000 points of complexity. Each field
costs 0.1 point and each object 1, and a list multiplies its records' points by its page size. The
queries select no plain list of records, such as an entry's `addedLabels`: Linear's page counts only
connections, but if it counted a plain list as 50 records, a page of issues would cost about 26,000.
`test/cost.test.ts` reckons each query by those rules, and again with a plain list as 50 records:

| Query | Points |
|---|---|
| The latest times (`SousLatest`) | 5 |
| A page of issues (`SousIssues`) | 2,387 |
| A page of comments (`SousComments`) | 1,637 |
| A page of one issue's further history (`SousHistory`) | 517 |
| The names of up to 250 labels (`SousLabels`) | 301 |

Linear allows an API key 3,000,000 points and 2,500 requests an hour, and an OAuth app 2,000,000
points an hour. What a poll costs depends on what changed:

- A quiet poll sends `SousLatest` alone: 5 points and 1 request. At one poll a minute that is 300
  points and 60 requests an hour.
- A poll that finds a new label reads one page of issues: about 2,390 points in 2 requests, plus 301
  when an entry names a label its issue no longer has. One that finds a new comment reads one page
  of comments: about 1,640 points. One that finds both costs about 4,030, so a change of each every
  minute comes to about 242,000 points and 180 requests an hour.
- A poll at every cap reads 5 pages of issues, 5 more pages of history for each of the 50 issues,
  the names of labels and 5 pages of comments: about 150,000 points in 262 requests. An API key's
  hourly limit covers about 20 such polls by points and 9 by requests. A team that changes faster
  than that for an hour is better served by webhooks.

Linear makes a history entry along with a new issue, such as the one that sets its first state. The
poll gives `opened` alone for a new issue, as a webhook does: it drops every entry made within a
second of the issue's creation. That also drops a real change made in that second, such as a label
an automation adds as the issue is made. A webhook gives that change as `labeled`; a poll does not.

| Kind | From | Id | Actor | Fields |
|---|---|---|---|---|
| `opened` | an issue created after the cursor | `<issue id>:opened` | the creator | `state` |
| `labeled` | a history entry's `addedLabelIds`, one per label | `<entry id>:labeled:<label id>` | the entry's actor | `label`, `state` |
| `unlabeled` | a history entry's `removedLabelIds`, one per label | `<entry id>:unlabeled:<label id>` | the entry's actor | `label`, `state` |
| `assigned` | a history entry with `toAssignee` | `<entry id>:assigned` | the entry's actor | `assignee` (the name), `state` |
| `unassigned` | a history entry with `fromAssignee`, or with `fromAssigneeId` alone | `<entry id>:unassigned` | the entry's actor | `assignee` (the name, or the user's id when Linear no longer shows that user), `state` |
| `closed` | a history entry whose `toState` is of type `completed`, `canceled` or `duplicate` | `<entry id>:closed` | the entry's actor | `state` |
| `reopened` | a history entry whose `fromState` is closed and whose `toState` is not | `<entry id>:reopened` | the entry's actor | `state` |
| `updated` | any other move of state, and an entry that gives no kind above, such as a new title | `<entry id>:updated` | the entry's actor | `state` |
| `commented` | a comment created after the cursor | `<comment id>:commented` | the comment's author | `comment`, `state` |

`state` is the name of the issue's current workflow state, such as `In Progress`. One history
entry can give several deliveries, such as two labels and an assignee changed at once. Each has the
label's id in its own id, so no two are the same. A label that was deleted or is hidden has no name
in the entry, so its `label` field is its id. A change from one assignee to another gives `assigned`
for the new one and `unassigned` for the one before, as the GitHub and GitLab connectors do.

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
| `unassigned` | Issue `update` whose `updatedFrom.assigneeId` names the assignee before | `<issue id>:unassigned:<user id>:<updatedAt>` | `assignee` (the user's id), `state` |
| `closed` | Issue `update` with `updatedFrom.stateId`, now completed, canceled or a duplicate | `<issue id>:closed:<state id>:<updatedAt>` | `state` |
| `reopened` | Issue `update` with `updatedFrom.stateId`, out of a closed state | `<issue id>:reopened:<state id>:<updatedAt>` | `state` |
| `updated` | Issue `update` that changes another state, or changes the title, description, priority, estimate, due date, project, milestone, cycle, parent or team | `<issue id>:updated:<updatedAt>` | `state` |
| `commented` | Comment `create` | `<comment id>:commented`, as a poll gives it | `comment` |

A webhook names a removed label's id only, so `fields.label` of an `unlabeled` webhook is the
label's id, not its name. Filter on `labels` to test what the issue still has. In the same way, a
webhook names the assignee before by id only, so `fields.assignee` of an `unassigned` webhook is
the user's id. A change from one assignee to another gives `assigned` and `unassigned`.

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
mark `Reported by sous.`, as a comment on the issue, with the `commentCreate` mutation. Linear takes
the identifier, such as `ENG-12`, as the issue id. An item that is not `linear:<identifier>`, or a
report with no item, is an error with a sentence and sends nothing. Linear's refusal, a failed
`commentCreate`, or an address that answers nothing is an error that names what went wrong.

## Bots

A delivery from a bot has `actor.bot: true`, and sous starts no run for it. That is how a run's own
report comment starts nothing. A delivery is a bot's in three cases, and only these:

- Linear flags the account. A change Linear credits to a bot (`botActor`: an integration, an
  OAuth app, a workflow or an AI) is a bot's, named by the bot's name or else its type. So is a
  user with `app: true`, and a webhook actor whose type is not `user`, such as an OAuth client or
  an integration.
- The comment carries the report's mark. Every report comment ends with the line
  `Reported by sous.`, after a blank line. A comment that ends with that mark, after a blank line
  or as its whole text, is a bot's, on poll and on webhooks. A comment that only quotes the words
  elsewhere is not.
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

Linear's webhook page shows no Issue update. `13-receive-unassigned.json` takes `updatedFrom` from
that page, which says it holds the previous values of the properties that changed. It takes
`assignee` and `assigneeId` from `IssueWebhookPayload` in the SDK's schema file. The unassignment
in `02-poll.json` takes `fromAssignee` and `fromAssigneeId` from `IssueHistory` in the same file.
Both pages are in the list below.

## Linear's documentation

The shapes came from these pages:

- [Webhooks](https://linear.app/developers/webhooks): the `Linear-Signature` header, the payload's
  fields (`action`, `actor`, `createdAt`, `data`, `type`, `updatedFrom`, `url`,
  `webhookTimestamp`), and the example Comment payload.
- [GraphQL](https://linear.app/developers/graphql): the endpoint, personal API keys and the
  `Authorization: <key>` header.
- [Pagination](https://linear.app/developers/pagination): `first`, `after`, `last`, `before`,
  `pageInfo`, newest first with `first` and oldest first with `last`, and `orderBy: updatedAt`.
- [Rate limiting](https://linear.app/developers/rate-limiting): the complexity of a query, at most
  10,000 points, and the points an API key gets each hour.
- [Filtering](https://linear.app/developers/filtering): `filter` with a date comparator such as
  `{ gt: <time> }`, and filters on related records such as an issue's team.
- The schema reference, at [Apollo Studio][schema]: `Issue`, `IssueHistory`, `Comment`, `User`
  (`app`, `isMe`), `ActorBot`, `WorkflowState`, `IssueFilter`, `CommentFilter`, `DateComparator`,
  `CommentCreateInput` and `commentCreate`.
- The SDK's schema file,
  [schema.graphql](https://github.com/linear/linear/blob/master/packages/sdk/src/schema.graphql):
  `EntityWebhookPayload`, `IssueWebhookPayload`, `CommentWebhookPayload`,
  `UserActorWebhookPayload`, `OauthClientActorWebhookPayload` and
  `IntegrationActorWebhookPayload`.

[schema]: https://studio.apollographql.com/public/Linear-API/variant/current/schema/reference
