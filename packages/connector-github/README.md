# @sous-run/connector-github

The sous connector for GitHub issues. It polls a repository's issue events, reads its `issues` and
`issue_comment` webhooks, and posts a run's reports as comments on the issue. sous runs it as a
separate program, `node dist/main.js <verb>`, through the protocol of
[`@sous-run/connector`](../connector/README.md).

## A trigger

```yaml
triggers:
  issues-labeled:
    connector: "@sous-run/connector-github@0.4.0"
    settings:
      repo: acme/app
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
```

`fix-issue` stands for a workflow of your own. It needs the inputs `ticket`, the issue as
`github:acme/app#12`, and `title`, since the server refuses a run that gives an input its workflow
lacks. The done report links the run's named result `pr_url`, so the workflow's `results` names
the file a step saves with the pull request's address.

`~/.sous/secrets.env` holds the token, one line:

```
GITHUB_TOKEN=github_pat_...
```

Then `sous trigger on issues-labeled` in the project folder. The first poll only sets the cursor.

The token can be your own. A label you add with your own account starts a run, since sous counts
only GitHub's bot accounts, the `self` logins, and its own report comments as bots. See
[Bots](#bots).

## Settings

| Setting | What it takes | Left out |
|---|---|---|
| `repo` | The repository as `owner/name`, such as `acme/app`. Poll needs it. | an error for poll |
| `api` | The REST API's address. GitHub Enterprise Server's is `https://<host>/api/v3`. The conformance kit sets it to its replay server. | `https://api.github.com` |
| `self` | A login, or a list of logins, whose events count as a bot's. Set it when you give sous a machine account of its own. | none |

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

Poll reads `GET /repos/{repo}/issues/events?per_page=100`. GitHub's page on the list names no
order. In practice the list comes newest first: a review saw strictly falling ids on 100 events
each of nodejs/node and microsoft/vscode. So poll reads page after page until a newest first page
reaches an event at or before its cursor, or a page with fewer than 100 events, or 10 pages. A
page out of that order does not stop the reading at the cursor: poll reads on until a page holds
no event after the cursor. Poll answers the new events oldest first, each once. The cursor is the
id of the newest event it read.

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
different ids, since a webhook does not carry the event's id. A trigger with `poll` refuses
webhooks, so one trigger never gets both, and its duplicate check compares ids of one source.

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

sous never reacts to a bot. Following design choice 38, a delivery's actor has `bot: true` in
three cases, and only these:

1. GitHub gives the account's type as `Bot`, as for an app's `[bot]` user or a bot account such
   as `renovate[bot]`.
2. The delivery is a comment that holds the report's mark, `<!-- sous -->`. Every report ends
   with it, and GitHub's Markdown hides an HTML comment, so the reader never sees it. Only
   webhooks give comments, so the mark matters on receive.
3. The account's login is one the `self` setting names.

The token's own user is not a bot. On one person's machine the token is often the person's own,
and their own label must start a run. The connector never asks GitHub who the token is. Give sous
a machine account and name it in `self` when you want every one of its actions ignored.

## Recordings

`recordings/` holds the cases the conformance kit replays, design section 6.4: a baseline poll, a
poll from its cursor with each kind poll gives, a restart from that cursor, one webhook per action
this connector maps, a ping, and a report. Run the kit on the folder with
`sous connector check packages/connector-github`.

## GitHub's documentation

The recordings' shapes and the rules above come from these pages:

- [List issue events for a repository][events]: the event list and its fields.
- [Issue event types][event-types]: each event's own fields (`label`, `assignee`, `rename`), and
  that `commented` is not in the issue events list.
- [Create an issue comment][comments]: the comment's request and its 201 answer.
- [Using pagination in the REST API][pagination]: `per_page` and `page`.
- [Webhook events and payloads][webhook-events]: the `issues` and `issue_comment` payloads, their
  actions, and the delivery headers.
- [Validating webhook deliveries][validating]: `X-Hub-Signature-256`, and the example secret,
  payload and signature the tests check.

[events]: https://docs.github.com/en/rest/issues/events?apiVersion=2022-11-28#list-issue-events-for-a-repository
[event-types]: https://docs.github.com/en/rest/using-the-rest-api/issue-event-types?apiVersion=2022-11-28
[comments]: https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28#create-an-issue-comment
[pagination]: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
[webhook-events]: https://docs.github.com/en/webhooks/webhook-events-and-payloads
[validating]: https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
