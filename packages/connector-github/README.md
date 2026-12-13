# @sous-run/connector-github

The sous connector for GitHub issues. It polls a repository's issue events, reads its `issues` and
`issue_comment` webhooks, and posts a run's reports as comments on the issue. sous runs it as a
separate program, `node dist/main.js <verb>`, through the protocol of
[`@sous-run/connector`](../connector/README.md).

## A trigger

```yaml
triggers:
  issues-labeled:
    connector: "@sous-run/connector-github@0.2.0"
    settings:
      repo: acme/app
    secrets: [GITHUB_TOKEN]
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

`~/.sous/secrets.env` holds the token, one line:

```
GITHUB_TOKEN=github_pat_...
```

Then `sous trigger on issues-labeled` in the project folder. The first poll only sets the cursor.

## Settings

| Setting | What it takes | Left out |
|---|---|---|
| `repo` | The repository as `owner/name`, such as `acme/app`. Poll needs it. | an error for poll |
| `api` | The REST API's address. GitHub Enterprise Server's is `https://<host>/api/v3`. The conformance kit sets it to its replay server. | `https://api.github.com` |
| `self` | A login, or a list of logins, whose events count as a bot's. Set it to the report token's user on a webhook trigger. | none |

A setting of the wrong form is an error that says the form it takes.

## Secrets per verb

| Verb | Secret | What it is |
|---|---|---|
| `poll` | `GITHUB_TOKEN` | A token that reads the repository's issues. |
| `receive` | `GITHUB_WEBHOOK_SECRET` | The webhook's secret, as you typed it on GitHub. |
| `report` | `GITHUB_TOKEN` | A token that writes the repository's issues. |

A fine-grained personal access token needs the repository's "Issues" permission, read for poll and
read and write for report. A classic token needs `repo`, or `public_repo` for a public repository.
The connector sends the token as `Authorization: Bearer`. A trigger that polls names only
`GITHUB_TOKEN`. One that receives webhooks names `GITHUB_WEBHOOK_SECRET`, and `GITHUB_TOKEN` too
when it reports.

## Poll

Poll reads `GET /repos/{repo}/issues/events?per_page=100`. GitHub lists the events newest first,
so poll reads page after page until it reaches an event at or before its cursor, or a page with
fewer than 100 events, or 10 pages. It answers the new events oldest first. The cursor is the id
of the newest event it read.

- A poll with no cursor is the baseline. It reads one page and answers no deliveries, with the
  newest event's id as the cursor, or `0` for a repository with no events.
- More than 1000 new events between two polls loses the oldest of them, since one poll reads at
  most 10 pages.
- The list holds the events of pull requests too, since GitHub counts a pull request as an issue.
  Their item has the pull request's number.
- The issue events list has no event for a new issue or a new comment. Poll gives neither.
  `opened` and `commented` come only from webhooks.

| GitHub's event | Kind | Fields |
|---|---|---|
| `labeled`, `unlabeled` | the same | `label`, the label's name |
| `assigned`, `unassigned` | the same | `assignee`, the assignee's login |
| `closed`, `reopened` | the same | |
| `renamed` | `updated` | |
| any other, such as `milestoned` or `locked` | GitHub's name | |

Every delivery has `state`, GitHub's state of the issue (`open` or `closed`), in `fields`. The list
gives the issue as it is now, so `state` and `labels` are those of the poll's time, not of the
event's.

| Key | From |
|---|---|
| `id` | the event's id |
| `source` | `github` |
| `item` | `github:<owner>/<name>#<number>`, the repository as GitHub spells it in the issue |
| `actor` | the event's actor, with `bot` |
| `title`, `body`, `link` | the issue's title, its text, and its page |
| `at` | the event's `created_at` |
| `labels` | the issue's label names |
| `raw` | the event as GitHub gives it |

## Webhooks

A trigger with no `poll` receives webhooks at the address `sous trigger list` prints. Receive
checks `X-Hub-Signature-256`, `sha256=` and the hex HMAC SHA-256 of the raw body keyed by
`GITHUB_WEBHOOK_SECRET`, in constant time. A missing or wrong signature is refused. The delivery's
id is the `X-GitHub-Delivery` header, which a redelivery from GitHub keeps.

| Event and action | Kind | Fields |
|---|---|---|
| `issues` `opened` | `opened` | |
| `issues` `labeled`, `unlabeled` | the same | `label` |
| `issues` `assigned`, `unassigned` | the same | `assignee` |
| `issues` `closed`, `reopened` | the same | |
| `issues` `edited` | `updated` | |
| `issues`, another action | GitHub's action | |
| `issue_comment` `created` | `commented` | `comment`, the comment's text |
| `issue_comment` `edited` or `deleted`, `ping`, any other event | no delivery | |

The keys are those of poll, with the webhook's payload as `raw`, its `sender` as the actor, and the
issue's `updated_at` as `at`. A comment's delivery has the comment as `body`, its page as `link`
and its `created_at` as `at`. A delivery from a webhook and one from poll for the same change have
different ids, since a webhook does not carry the event's id. Use one or the other in a trigger.

To set up the webhook, on GitHub open the repository's Settings, then Webhooks, then Add webhook:

1. Payload URL: the address `sous trigger list` prints. GitHub must reach it, so the sous server
   needs a public address, such as a tunnel to `127.0.0.1`.
2. Content type: `application/json`. The form type works too.
3. Secret: a long random text, the same as `GITHUB_WEBHOOK_SECRET` in `~/.sous/secrets.env`.
4. Events: "Let me select individual events", then Issues and Issue comments.

## Reports

Report posts `POST /repos/{owner}/{name}/issues/{number}/comments` on the item's issue. The comment
is the report's text, then its link when it has one, then the mark `<!-- sous -->`, each a
paragraph. GitHub hides the mark when it shows the comment. A report whose item is not
`github:<owner>/<name>#<number>` is an error.

## Bots

A delivery's actor has `bot: true` when GitHub gives its type as `Bot`, as for an app or a
`[bot]` account, or when its login is the token's own user. sous never reacts to a bot, so it
never reacts to its own reports.

- Poll learns the token's own user from `GET /user`. An app's installation token may not read it.
  GitHub then answers 403, and poll goes on: the app's own events come from its `[bot]` user,
  whose type is `Bot`.
- A webhook carries no token, so receive takes the token's user from the `self` setting. A comment
  that holds the mark of a report is a bot's too, so a report's own comment webhook never starts
  a run, with `self` or without it.

## Recordings

`recordings/` holds the cases the conformance kit replays, design section 6.4: a baseline poll, a
poll from its cursor with each kind poll gives, a restart from that cursor, one webhook per action
this connector maps, a ping, and a report. Run the kit on the folder with
`sous connector check packages/connector-github`.

## GitHub's documentation

The recordings' shapes and the rules above come from these pages:

- [List issue events for a repository](https://docs.github.com/en/rest/issues/events?apiVersion=2022-11-28#list-issue-events-for-a-repository): the event list and its fields.
- [Issue event types](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types?apiVersion=2022-11-28): each event's own fields (`label`, `assignee`, `rename`), and that `commented` is not in the issue events list.
- [Create an issue comment](https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28#create-an-issue-comment): the comment's request and its 201 answer.
- [Get the authenticated user](https://docs.github.com/en/rest/users/users?apiVersion=2022-11-28#get-the-authenticated-user): `GET /user`.
- [Using pagination in the REST API](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api): `per_page` and `page`.
- [Webhook events and payloads](https://docs.github.com/en/webhooks/webhook-events-and-payloads): the `issues` and `issue_comment` payloads, their actions, and the delivery headers.
- [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries): `X-Hub-Signature-256`, and the example secret, payload and signature the tests check.
