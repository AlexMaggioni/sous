# @sous-run/connector-jira

The sous connector for Jira Cloud. It polls a project's issues or receives Jira's webhooks, gives
sous one delivery per change, and reports a run's progress as a comment on the issue.

A trigger names it in `.sous/triggers.yaml` as `connector: "@sous-run/connector-jira@0.4.0"`. The
connector speaks the protocol of `@sous-run/connector`: `describe`, `poll`, `receive` and `report`.

## Settings

| Setting | What it takes | Verbs |
|---|---|---|
| `site` | The Atlassian site's address, such as `https://acme.atlassian.net`. Links point there. | all |
| `api` | The API's address. Left out, it is the site. | all |
| `project` | A project key, such as `ENG`. The poll reads that project's issues. | poll |
| `jql` | A JQL query in place of `project`, without `ORDER BY`. | poll |
| `account` | The account id of a machine account you gave sous. Its changes count as a bot's. | poll, receive |

A poll needs `project` or `jql`. A setting that is missing or of the wrong type fails the verb
with a sentence that names it.

## Secrets

| Verb | Secrets |
|---|---|
| `poll` | `JIRA_EMAIL` and `JIRA_API_TOKEN` |
| `receive` | `JIRA_WEBHOOK_SECRET` |
| `report` | `JIRA_EMAIL` and `JIRA_API_TOKEN` |

`JIRA_EMAIL` is the Atlassian account's email and `JIRA_API_TOKEN` an API token of that account,
which you make at https://id.atlassian.com/manage-profile/security/api-tokens. The connector signs
in with Basic auth. `JIRA_WEBHOOK_SECRET` is any long random text that you also put in the webhook's
address. Each goes in `~/.sous/secrets.env` as `NAME=value`.

## What a delivery holds

Every delivery has `source: "jira"`, `item: "jira:<key>"` (such as `jira:ENG-3`), the issue's
summary as `title`, `https://<site>/browse/<key>` as `link`, the issue's labels as `labels`, and
the issue's status name as `fields.state`. `at` is Jira's time of the change.

| Kind | When | Fields and body |
|---|---|---|
| `opened` | An issue was created. | `body` is the description's text. |
| `labeled` | A label was added. One delivery per label. | `fields.label` |
| `unlabeled` | A label was removed. One delivery per label. | `fields.label` |
| `assigned` | The assignee changed to someone. | `fields.assignee` is their display name. |
| `unassigned` | The assignee was cleared, or changed to someone else. | `fields.assignee` is the display name of the person taken off. |
| `closed` | The status moved into the done category. | `fields.state` is the new status. |
| `reopened` | The status moved out of the done category. | `fields.state` is the new status. |
| `updated` | Any other field changed, or a status moved between two categories that are not done. | `fields.field` is the field's name, such as `Fix Version` or `Sprint`. A status move gives `fields.state`, the new status, and no `fields.field`. |
| `commented` | A comment was added. | `body` and `fields.comment` are its text. |

A resolution change in the same change as a status change gives no delivery of its own. A change
of assignee from one person to another gives `assigned` for the new person, then `unassigned` for
the old one. The other four connectors' webhooks give both too. That `unassigned` has the id
`history:<changelog id>:assignee:unassigned`. A person with no display name in the changelog is
named by account id.

Ids are the same from a poll and from a webhook: `opened:<issue id>`, `comment:<comment id>`,
`history:<changelog id>:<field name>`, and `history:<changelog id>:labeled:<label>` or
`...:unlabeled:<label>` for labels. The field's name is the one the changelog gives, such as
`Fix Version`, because a webhook's changelog has no field id.

Jira writes one changelog item for each value added to a field such as Fix Version or Component,
while Labels comes as one item with the labels separated by spaces. Two custom fields can also
have one name. So when an id comes again within one change, the second gets `:2` after it, and
the next free number when that is taken too. Adding the versions 1.2 and 1.3 in one edit gives
`history:<changelog id>:Fix Version` and `history:<changelog id>:Fix Version:2`. Beside two fields
named Team, a field named `Team:2` gets `history:<changelog id>:Team:2:2`. The connector counts
the items in the order Jira lists them, and assumes Jira lists them in the same order in
the search and in a webhook.

`raw` holds Jira's own JSON. From a poll it is the changelog history or the comment, and for
`opened` the issue without its changelog and comments. From a webhook it is the whole payload.

### Bots

`actor.bot` is true in three cases, on a poll and on a webhook alike:

1. Jira flags the account as an app: its `accountType` is `app`, such as Automation for Jira.
2. The delivery is a comment that sous's own report wrote. Its last line is `Reported by sous.`
3. The account is the one the `account` setting names.

The token's own user is not a bot by itself. The token is often your own, and your own label must
start a run. The connector does not look the token's user up. When you give sous a machine
account of its own, put that account's id in `account`. You find it in the `accountId` that
`https://<site>/rest/api/3/myself` answers while you are signed in as that account.

The report's mark is a visible last line because Jira keeps nothing hidden that a poll and a
webhook both carry. Jira's document format has no HTML comment, and a comment's properties come
neither with the search's comments nor with a webhook's comment.

## Polling

The first poll is a baseline. It reads the newest issues and gives no deliveries.

Each poll after it searches with `GET /rest/api/3/search/jql`, `updated >=` a day before the
cursor's time, newest first, with the changelog and the comments. A day covers the time zone Jira
reads the JQL date in. The poll stops at the first issue updated before the cursor's time, and
reads at most 5 pages of 50 issues. It gives the events at or after the cursor's time that the
cursor does not list, oldest first. A status change asks `GET /rest/api/3/status` for each
status's category.

Jira's search shows a change some seconds late, so an issue changed earlier can show up after one
changed later. The cursor's time therefore stays 5 minutes behind the newest change the poll read,
and the cursor lists the ids of the events after that time that a poll gave or the baseline saw.
A change that shows up late within those 5 minutes comes on the next poll, and no event comes
twice.

Limits:

- When more than 250 issues changed since the last poll, the poll reads the 250 newest, writes a
  line to stderr, and moves its cursor past the rest. Poll often enough that this does not happen.
- The search gives each issue's recent changelog and comments. An issue changed many times
  between two polls can lose its older events.
- A change the search shows more than 5 minutes after a later change is lost.
- Renaming a custom field within 5 minutes of a change to it gives that change again, under the
  new name, since its id holds the field's name.

## Webhooks

A trigger that has no `poll` receives webhooks at the address `sous trigger list` prints, behind
a tunnel or a public address. Jira proves a webhook with a secret in the address: add
`?secret=<the value of JIRA_WEBHOOK_SECRET>` to it. The connector compares it in constant time,
and refuses a request whose secret is missing or different.

To set one up, in Jira go to Settings, then System, then WebHooks, and create a webhook:

- URL: `https://<your public address>/hooks/<project>/<trigger>?secret=<secret>`.
- Events: Issue created and updated, and Comment created.
- JQL: the same issues as the trigger, such as `project = ENG`.

Jira's own webhook signature, the `X-Hub-Signature` header, is not used.

The events the connector maps are `jira:issue_created` (`opened`), `jira:issue_updated` (each
change of its changelog, and the comment it may carry) and `comment_created` (`commented`). It
accepts any other event with no deliveries. A webhook names only the issue's current status, so
a status change is `closed` or `reopened` by that status's category, and a change that clears the
resolution is `reopened`. When the issue in the webhook has no status, a status change that sets
the resolution is `closed`, and `fields.state` is the change's new status.

A webhook carries the issue in the form of the REST API's version 2. A description or a comment's
body is wiki markup text, which a webhook's delivery keeps as it is in `body`. A poll reads the
version 3 document and gives its plain text, so the two bodies of one event can differ in
markup. The ids are the same.

## Reports

A report posts a comment on the issue with `POST /rest/api/3/issue/<key>/comment`, in the
Atlassian document format: the report's text, then its link, then the line `Reported by sous.`
A report on an item that does not start with `jira:` fails with a sentence and sends nothing.

## A trigger

```yaml
triggers:
  jira-sous-label:
    connector: "@sous-run/connector-jira@0.4.0"
    settings:
      site: https://acme.atlassian.net
      project: ENG
    secrets: [JIRA_EMAIL, JIRA_API_TOKEN]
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
`jira:ENG-3`, and `title`, since the server refuses a run that gives an input its workflow lacks.
The done report links the run's named result `pr_url`, so the workflow's `results` names the file
a step saves with the pull request's address.

For webhooks, leave out `poll` and list
`[JIRA_WEBHOOK_SECRET, JIRA_EMAIL, JIRA_API_TOKEN]` as secrets.

## Recordings

`recordings/` holds the cases the conformance kit replays: a baseline, a poll from it over two
pages with each kind but `unassigned`, a restart from that poll's cursor, webhooks that give
`opened`, `labeled`, `assigned` and `commented`, one it ignores, a reassignment that gives
`assigned` and `unassigned`, a report, and a webhook of a report's own comment.

Atlassian's pages show no assignee change, so `10-receive-reassigned.json` follows two other
shapes. In the REST v3 API's `ChangeDetails`, `from` and `fromString` hold the old value, and `to`
and `toString` the new one. The `jira:issue_updated` example on the webhooks page has an
`issuetype` item with an id in `from` and `to` and a name in `fromString` and `toString`. For an
assignee, the id is the account id.

## Jira's documentation

- Issue search:
  https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-jql-get
- The current user, to find an account id:
  https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/#api-rest-api-3-myself-get
- Comment properties, which the search and webhooks leave out:
  https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comment-properties/
- Statuses:
  https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflow-statuses/#api-rest-api-3-status-get
- Comments:
  https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/#api-rest-api-3-issue-issueidorkey-comment-post
- Webhooks: https://developer.atlassian.com/cloud/jira/platform/webhooks/
- The Atlassian document format:
  https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
- Basic auth with an API token:
  https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/
