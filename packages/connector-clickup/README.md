# @sous-run/connector-clickup

The sous connector for ClickUp tasks. A trigger with it starts a workflow when a task changes in a
ClickUp workspace, and the run's reports come back as comments on the task.

It polls the workspace's task list, or receives ClickUp's webhooks, and posts reports as task
comments. It calls ClickUp's API v2 with the person's API token. Its deliveries have the source
`clickup` and the item `clickup:<task id>`.

## Settings

| Setting | What it takes | Left out |
|---|---|---|
| `team` | The workspace id, the number after `app.clickup.com/` in the workspace's address. Poll needs it. | poll refuses |
| `list` | A list id, or a list of them. Poll reads only these lists. | every list |
| `space` | A space id, or a list of them. Poll reads only these spaces. | every space |
| `user` | The user id of an account you gave sous as its own. Its tasks and changes are a bot's. | no account is sous's |
| `api` | ClickUp's API address. The conformance kit sets it to its own server. | `https://api.clickup.com/api` |

An id is a number, or text of digits. A setting of another shape fails the call with a sentence
that names it.

## Secrets

Each verb gets only its own secret, from `~/.sous/secrets.env`:

| Verb | Secret | What it is |
|---|---|---|
| poll | `CLICKUP_TOKEN` | A personal API token, `pk_...`, from ClickUp's Settings, Apps. It goes as `Authorization: <token>`. |
| receive | `CLICKUP_WEBHOOK_SECRET` | The `secret` ClickUp answers when the webhook is created. |
| report | `CLICKUP_TOKEN` | The same token. |

A trigger lists the names it uses in `secrets`.

## Poll

Poll reads `GET /v2/team/{team}/task` with `order_by=updated`, `subtasks=true` and
`include_closed=true`, so it sees every list, subtask and closed task the token can see.

- The first poll is the baseline. It reads one page, newest first, gives no delivery, and keeps
  the latest `date_updated` as its cursor, or `0` for a workspace with no task. When that page is
  full it reads the first page in reverse too, and keeps the latest of both.
- Each later poll asks for `date_updated_gt=<cursor>` with `reverse=true`, oldest first. It reads
  pages of 100 tasks while a page is full, at most 5 pages, so one poll gives at most 500
  deliveries. Its next cursor is the latest `date_updated` it read.
- It skips a task updated at or before the cursor, and answers the deliveries oldest first.
- For each `updated` task it reads the task's comments, `GET /v2/task/{id}/comment`, at most 50
  in one poll, to tell a report's comment (see [Bots](#bots)). When the fiftieth read falls inside
  a group of tasks with one `date_updated`, poll gives the rest of that group without the check,
  so an update of the report's among them would read as a person's. It stops at the next later
  task.
- When the fifth page or the comment reads stop a poll, the next cursor is the latest
  `date_updated` before the time it stopped at. The next poll reads the tasks of that time again,
  so a task that shares that millisecond with one it read is not lost. The ones it gave come back
  with the same ids, and sous drops them as duplicates. When the fifth page stops a poll whose 500
  tasks all share one time, the cursor is that time, and the tasks of that time past the fifth
  page are lost.
- sous saves the id of a delivery only when it passes every check, so a report's update that one
  poll gave as a bot's is no duplicate when it comes again. When the next poll gives it past the
  fiftieth comment read, inside a group of tasks with one `date_updated`, it reads as a person's.
- One poll makes at most 55 requests: 5 pages and 50 comment reads. ClickUp allows a token 100
  requests a minute on most plans, and every call with the same token counts, reports too. So
  these numbers stay under the limit with `poll: 1m` or slower. A busy workspace polled every
  `10s` or `30s` can pass it. ClickUp then answers 429, and the poll fails with the sentence
  `ClickUp answered 429 to ...`. sous keeps the cursor and tries the poll again after 30 seconds,
  then 1, 2 and 4 minutes, up to 30, so no task is lost, only late. A quiet workspace makes one
  request a poll, plus one for each updated task, so a short poll is fine there.
- ClickUp pages by offset. When a task the poll read on one page changes before it reads the
  next, every later task moves up one place, and the first task of the next page is skipped, for
  good unless it changes again. The window is the few milliseconds between two pages of one
  poll, so the connector accepts it. Paging by time instead would loop on a page of 100 tasks
  that share one millisecond.

ClickUp's API gives no task history, so poll gives one delivery for each task updated since the
cursor, and its kind comes from the task's own times:

| Kind | When | `at` | Actor |
|---|---|---|---|
| `opened` | the task was made after the cursor | `date_created` | the creator |
| `closed` | its status type is `closed` or `done`, and it closed after the cursor | `date_closed`, else `date_done` | none |
| `updated` | any other change | `date_updated` | none |

Every poll delivery has the task's name as `title`, its `text_content` as `body` when it has some,
its tags as `labels`, its `url` as `link`, its status as `fields.state`, and the task as `raw`. Its
id is `<task id>@<date_updated>`, so a later change gives a new delivery and the same change read
twice gives the same id. ClickUp names no one who updated or closed a task, so those have no
actor.

Poll gives no `labeled`, `unlabeled`, `commented`, `assigned`, `unassigned` or `reopened`. A tag or
an assignee added or removed reads as `updated`. Those kinds need the webhook. A deleted task gives
nothing.

A report's comment changes the task's `date_updated`, so poll sees an `updated` task after each
report. Poll gives that update as a bot's when the task's newest comment ends with the report's
mark and came within 2 seconds of `date_updated`, so a trigger that filters on labels or state
alone does not start again. A person's change and a report's comment between the same two polls
give one update, the report's, which is then a bot's. Use the webhook to see each change.

A poll's `updated` has no actor, so the mark is all that tells a report's update from a person's.
When the check misses, the update reads as a person's. That happens past the fiftieth comment read
in a poll, or when ClickUp records the update more than 2 seconds after the report's comment. A
trigger whose `when` matches such an update, one with no `kind` or with `kind: updated`, then starts
a run on the task once its last run has ended. That run's reports update the task again, so the
runs can follow each other with no end. A trigger on `kind: opened` or `kind: closed` is safe,
since a report's update gives neither. For any other poll trigger, use the webhook, or have the
workflow change what `when` matches, such as by removing the tag.

## Webhooks

Receive checks `X-Signature`, the hex HMAC SHA-256 of the raw body keyed by
`CLICKUP_WEBHOOK_SECRET`, in constant time. A missing or wrong signature, or a body that is not
JSON, is refused.

It gives deliveries for each entry of the body's `history_items`, by the entry's `field`:

| Field | Kind | Fields |
|---|---|---|
| `task_creation` | `opened` | |
| `status`, into a `closed` or `done` type | `closed` | `state` |
| `status`, out of a `closed` or `done` type | `reopened` | `state` |
| `status`, any other | `updated` | `state` |
| `tag` | `labeled`, one for each tag added | `label` |
| `tag` with no tag added, or `tag_removed` | `unlabeled`, one for each tag removed | `label` |
| `assignee_add` | `assigned` | `assignee`, the user's name |
| `assignee_rem` | `unassigned` | `assignee`, the removed user's name |
| `comment` | `commented`, with the comment as `body` | `comment` |
| any other, such as `due_date` or `priority` | `updated` | `field`, its name |

The first status of a new task, whose `before` has the type `removed`, gives nothing: its
`task_creation` entry gives `opened`. ClickUp sends a change from one assignee to another as an
`assignee_add` entry and an `assignee_rem` entry, so it gives `assigned` and `unassigned`, as the
GitHub and GitLab connectors do. An event with no task or no history, such as `taskDeleted` or
`listUpdated`, is accepted with no delivery.

The id is the history entry's id. ClickUp sends one change twice, as `taskUpdated` and as its own
event such as `taskStatusUpdated`, with the same entry id, so sous drops the second as a
duplicate. A tag's id adds `:<tag name>`. Each delivery has the task as `item` and `link`, the
entry's `date` as `at`, its `user` as actor, and the whole body as `raw`. Webhook deliveries have
no title or labels, since ClickUp's body does not give the task.

### Setting up the webhook

Create the webhook with the API, with the token of the user it acts for. The endpoint is the
address `sous trigger list` prints for the trigger, behind a tunnel or a public address, since
ClickUp needs `https`.

```sh
curl -X POST "https://api.clickup.com/api/v2/team/<team>/webhook" \
  -H "Authorization: $CLICKUP_TOKEN" -H "Content-Type: application/json" \
  -d '{"endpoint": "https://<public address>/hooks/<project>/<trigger>",
       "events": ["taskCreated", "taskUpdated", "taskStatusUpdated", "taskTagUpdated",
                  "taskAssigneeUpdated", "taskCommentPosted"],
       "list_id": <list id>}'
```

The answer's `webhook.secret` goes into `~/.sous/secrets.env` as `CLICKUP_WEBHOOK_SECRET`.

## Bots

sous drops a delivery from a bot, so it never answers its own reports. A delivery is a bot's in
three cases, and only these (design choice 38):

- Its user is ClickBot, which acts for ClickUp's automations. The connector knows it by the name
  `ClickBot` or the user id `-1`.
- It is sous's report: a comment whose last line is `Reported by sous.`, the mark each report's
  comment ends with. The webhook gives such a comment as `commented` from a bot. Poll gives the
  task's update as a bot's when the task's newest comment carries the mark and came within 2
  seconds of the update.
- Its user is the account `settings.user` names. Set it when you give sous an account of its own.
  That account's id is `user.id` of `GET /v2/user` with its token.

The token's own user is a person unless `settings.user` names it. With your own token, a tag you
add starts a run, and the connector never asks ClickUp who the token is.

The mark is a visible line because ClickUp keeps no hidden part in a comment. The report posts
`comment_text`, which is plain text, so a Markdown comment such as `<!-- sous -->` would show as
it is. `comment_markdown` turns Markdown into ClickUp's rich text, which has no hidden block
either, and a comment has no field of its own for the API to set. A person's comment that ends
with the same line counts as sous's.

## Report

Report posts the report's text as a comment on the item's task, `POST /v2/task/{id}/comment`, with
the link on a line of its own when the report has one, the line `Reported by sous.` last, and
`notify_all: false`. An item that is not `clickup:<task id>`, or no item, fails with a sentence.

## A trigger

A trigger that starts `fix-task` when a task gets the tag `sous`, by webhook:

```yaml
triggers:
  clickup-sous:
    connector: "@sous-run/connector-clickup@0.4.0"
    settings:
      team: "9012345678"
    secrets: [CLICKUP_TOKEN, CLICKUP_WEBHOOK_SECRET]
    when:
      kind: labeled
      fields.label: sous
    workflow: fix-task
    inputs:
      ticket: "{{ item }}"
      link: "{{ link }}"
    report:
      to: source
      link: pr_url
```

`fix-task` stands for a workflow of your own. It needs the inputs `ticket`, the task as
`clickup:<task id>`, and `link`, the task's page, since the server refuses a run that gives an
input its workflow lacks. The done report links the run's named result `pr_url`, so the
workflow's `results` names the file a step saves with the pull request's address.

The same trigger by polling adds `poll: 1m`, and matches new tasks that have the tag, since poll
gives no `labeled`:

```yaml
    poll: 1m
    when:
      kind: opened
      labels: { contains: sous }
```

## Recordings

`recordings/` holds the conformance kit's cases: the baseline poll, a poll with each poll kind, a
poll after a restart, a receive case for each webhook kind, a deleted task, and a report. Their
response bodies follow ClickUp's documented shapes, cut to the fields the connector reads and the
ones that name a thing. ClickUp's [task webhook payloads][payloads] show no removed tag and no
removed assignee. `21-receive-tag-removed.json` and `22-receive-assignee-removed.json` take the
shape of that page's added tag and added assignee, with the tag or the user in `before` and `after`
null. Handlers written against ClickUp's webhooks disagree on where an `assignee_rem` entry holds
the user, so the connector reads `before`, then `after`.

[payloads]: https://developer.clickup.com/docs/webhooktaskpayloads

## What it follows

- [Get Filtered Team Tasks](https://developer.clickup.com/reference/getfilteredteamtasks): the
  task list, its parameters and the task's fields.
- [Get Authorized User](https://developer.clickup.com/reference/getauthorizeduser): the id of
  an account's user, for `settings.user`.
- [Create Task Comment](https://developer.clickup.com/reference/createtaskcomment): the report.
- [Get Task Comments](https://developer.clickup.com/reference/gettaskcomments): the comments poll
  reads, newest first, with each comment's `date` and `comment_text`.
- [Rate limits](https://developer.clickup.com/docs/rate-limits): 100 requests a minute for a
  token on most plans.
- [Webhooks](https://developer.clickup.com/docs/webhooks): the events and their retries.
- [Webhook signature](https://developer.clickup.com/docs/webhooksignature): `X-Signature`.
- [Task webhook payloads](https://developer.clickup.com/docs/webhooktaskpayloads): the history
  entries of each task event.
- [Create Webhook](https://developer.clickup.com/reference/createwebhook): the webhook's secret.
- [The API's page index](https://developer.clickup.com/llms.txt), which lists no task history.

Four points the pages leave open, which the live story checks:

- Which way `reverse=true` turns the order of `order_by=updated`. The connector reads that the
  default is newest first and the reverse is oldest first. The baseline reads both orders when it
  has to, and a later poll reads every page up to its cap, so the guess matters only past 500
  tasks in one poll. Past that, the wrong order would skip the tasks between the fifth page and
  the newest.
- The shape of a removed tag. The pages show an added one in `after`. The connector reads a removed
  one from `before`, as for a status, or from `after` when `before` has none.
- ClickBot's user. The connector knows it by the name `ClickBot` or the id `-1`.
- How close a comment's `date` and the task's `date_updated` are. The connector takes them as one
  change within 2 seconds.

The pages show no removed assignee either, and the live story does not check one. The connector
reads an `assignee_rem` entry and takes the user from `before`, or from `after` when `before` has
none.
