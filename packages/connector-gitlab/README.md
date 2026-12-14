# @sous-run/connector-gitlab

The sous connector for GitLab issues. A trigger with it starts a run when an issue of a GitLab
project opens, closes, gets a label or a comment, and posts the run's reports as notes on the
issue. It polls GitLab's REST API, or receives the project's webhooks.

```yaml
# .sous/triggers.yaml
triggers:
  issues-labeled:
    connector: "@sous-run/connector-gitlab@0.4.0"
    settings:
      project: acme/app
    secrets: [GITLAB_TOKEN]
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
`gitlab:acme/app#3`, and `title`, since the server refuses a run that gives an input its workflow
lacks. The done report links the run's named result `pr_url`, so the workflow's `results` names
the file a step saves with the merge request's address.

## Settings

| Setting | What it takes | Left out |
|---|---|---|
| `project` | The project's numeric id, such as `42`, or its path, such as `acme/app`. The connector encodes a path for the address. Items name the project as this setting gives it. | Required to poll. A report takes the project from its item. A webhook without it names the project by the payload's `path_with_namespace`. With it, a webhook of another project is refused. |
| `api` | The address of GitLab's REST API, such as `https://gitlab.example.com/api/v4` for a self-managed GitLab. | `https://gitlab.com/api/v4` |
| `user` | The username of an account that is sous's own, such as a machine account you gave sous. Its actions are a bot's. | No account counts as sous's own. |

A setting with a problem fails the call with a sentence that names it, such as "The setting
project is missing."

## Secrets

Each verb reads only the secret it needs, from `~/.sous/secrets.env`:

| Verb | Secret | What it is |
|---|---|---|
| `poll` | `GITLAB_TOKEN` | An access token with the `api` scope, sent as `PRIVATE-TOKEN`. `read_api` is enough for polling alone. |
| `receive` | `GITLAB_WEBHOOK_SECRET` | The webhook's secret token. |
| `report` | `GITLAB_TOKEN` | The same token. It needs the `api` scope to post notes. |

Your own personal access token works: your own labels and comments start runs. A project access
token reaches only the one project, and GitLab names its user `project_<id>_bot_<random>`, which
the connector marks as a bot.

## What it gives

Every delivery's `item` is `gitlab:<project>#<iid>`, such as `gitlab:acme/app#3`, and its
`source` is `gitlab`. `actor.name` is the GitLab username. `title`, `link` and `labels` are the
issue's. `at` is GitLab's time of the event. `fields.state` is GitLab's word for the issue's state
after the event: `opened` or `closed`. `raw` is GitLab's own payload.

| Kind | Poll | Webhook | Id | Also |
|---|---|---|---|---|
| `opened` | an issue event `opened` | Issue Hook, action `open` | `event-<id>`, or `issue-<id>-<at>-opened` | `body` is the description |
| `closed` | an issue event `closed` | Issue Hook, action `close` | `event-<id>`, or `issue-<id>-<at>-closed` | |
| `reopened` | an issue event `reopened` | Issue Hook, action `reopen` | `event-<id>`, or `issue-<id>-<at>-reopened` | |
| `labeled`, `unlabeled` | a label event `add` or `remove` | Issue Hook, action `update`, with `changes.labels` | `label-<id>`, or `issue-<id>-<at>-labeled-<label id>` or `issue-<id>-<at>-unlabeled-<label id>` | `fields.label`, the label's name |
| `commented` | a note event on an issue | Note Hook on an issue, action `create` | `note-<note id>` for both | `body` and `fields.comment`, the note's text; `link` goes to the note |
| `assigned`, `unassigned` | none | Issue Hook, action `update`, with `changes.assignees` | `issue-<id>-<at>-assigned-<username>` or `issue-<id>-<at>-unassigned-<username>` | `fields.assignee`, the username |
| `updated` | none | Issue Hook, action `update`, with other changes, such as the title or the description | `issue-<id>-<at>-updated` | |

An issue event or an Issue Hook action that the table does not name keeps GitLab's own word as
its kind, such as `deleted`.

A poll and a webhook give the same id for a comment, since GitLab gives the note's id to both. The
other kinds have no id that both share, so a trigger should poll or receive, not both.

GitLab's events API has no label or assignee events. So a poll also lists the issues updated since
the poll before, and reads each one's label events. Assignments and other edits come only from
webhooks. System notes, such as "added ~bug label", give no delivery: the label event gives it.

## Bots

A delivery has `actor.bot` true in three cases, on a poll and on a webhook alike:

- The username is a project or group access token's bot user, `project_<id>_bot_<random>` or
  `group_<id>_bot_<random>`, or on older GitLab `project_<id>_bot` or `project_<id>_bot<n>`.
- It is a comment that ends with `<!-- sous -->`, after any trailing space. sous's report puts that
  mark on its last line. GitLab's Markdown hides an HTML comment, so nobody reading the issue sees
  it. A comment that quotes a report has the mark inside, not at the end, and counts as a person's.
- The username is the one the `user` setting names.

The token's own user is not a bot. On your own machine that token is often yours, and your own
label must start a run. Its other actions count as a person's.

The connector does not know a GitLab service account by its name. Give sous's service account in
the `user` setting to mark its actions.

## Polling

The first poll is a baseline: it gives no deliveries. Its cursor holds the newest issue event and
the newest comment the token may see, and the newest issue update. Each later poll reads:

1. `GET /projects/:id/events?target_type=issue`, then `target_type=note`, newest first, in pages
   of 100. Each list has its own mark in the cursor, since the two lists share one id sequence.
   GitLab leaves out the events the token may not see after it pages them, so a page can be short
   or empty while later pages hold events. The connector follows the `x-next-page` header, or a
   `Link` header with `rel="next"`, until a page reaches the mark. It reads 10 pages at most per
   list. With more than 1000 new events of one type since the poll before, the older ones are
   skipped.
2. `GET /projects/:id/issues?updated_after=...&order_by=updated_at&sort=asc&per_page=100`, the
   issues changed since the cursor's time, oldest update first.
3. `GET /projects/:id/issues?iids[]=...` for the issues of new events that step 2 did not list, in
   lists of 100, two lists at most. An event whose issue is still unread then waits, with the
   events after it in its list, for the next poll.
4. `GET /projects/:id/issues/:iid/resource_label_events`, up to 10 pages, for each issue of step 2
   in turn, then the next page of the list, while the poll has made fewer than 50 requests. Each
   next page starts at the last update of the page before. An issue that changes again during the
   polls moves to the end of the list, and the next page starts by time, so no other issue moves
   past the reads.

A poll makes 50 requests at most: 20 pages of events, the issue list, 2 lists of issues, and the
label reads and list pages. GitLab.com's Free plan allows 100 API requests a minute, so keep `poll`
at `1m` or longer there. A poll that has more to read goes on from there the next time.

When a whole page of the list has one update time, as a bulk edit gives, the next page of that time
goes by place. A comment on an issue of that time between two pages moves the next page one issue
on, past an issue. So a poll that read any issue of such a time ends there, and the next poll lists
that time again from its first page and skips the issues read. A poll that reads none of them goes
past that time. A poll can list about 4,700 issues of one update time. Near that size the polls get
slow before they fail: each poll reads one issue fewer for each page it lists again, so 4,700 issues
take about 445 polls, about 7 and a half hours at `1m`, and no other label event comes in that time.
The cursor then reaches about 350,000 characters. With more, a poll fails with a message that names
the project, the time and the issues read, sous logs it and tells you, and the label events stop
there until some of those issues change.

The cursor is a JSON text: the mark of each event list, where the next issue list starts,
the issues read since that time, the time after which a label event is new, and the label events
given after that time. A poll skips an issue it read with the same update. GitLab can show a label
event a moment after the update that made it, so an issue updated less than 5 seconds before the
newest time GitLab showed, its `Date` header or the newest update listed, is read once more on the
next poll. The next issue list starts 5 seconds before that newest time, or where the poll stopped.
A label event the polls gave stays in the cursor until a poll reaches the end of the list, so it
never comes twice. The cursor is about 160 characters when the polls are caught up. It grows while
they read a burst and shrinks after: it reached 34,000 characters during a burst of 1,000 issues,
73,000 during 1,000 issues of one update time, and 162,000 during 2,200 of one time.

With quiet event lists, a poll reads the label events of about 45 issues, so a burst of N changed
issues takes about N / 45 polls. Issues of one update time take longer past the first page, since
each poll lists that time again from its first page: 1,000 took 24 polls, and 2,200 took 63.
Without a `Date` header, as in a recording, each issue of a burst shorter than 5 seconds is read
twice, so the burst takes twice as many polls. The deliveries of a poll come oldest first.

When the baseline finds no event the token may see, that list's mark is the newest issue update,
and a later poll gives the events after that time.

## Webhooks

In the project on GitLab, go to Settings, Webhooks, Add new webhook:

1. URL: the trigger's address, which `sous trigger list` prints, behind a public address such as a
   tunnel to `sous serve`.
2. Secret token: the value of `GITLAB_WEBHOOK_SECRET`.
3. Triggers: Issues events and Comments.

The trigger has no `poll`, and its `secrets` list both names:

```yaml
triggers:
  issue-comment:
    connector: "@sous-run/connector-gitlab@0.4.0"
    settings:
      project: acme/app
    secrets: [GITLAB_WEBHOOK_SECRET, GITLAB_TOKEN]
    when:
      kind: commented
    workflow: answer-comment
    inputs:
      ticket: "{{ item }}"
      comment: "{{ fields.comment }}"
```

`answer-comment` stands for a workflow of your own, with the inputs `ticket` and `comment`.

GitLab sends the secret token as it is in the `X-Gitlab-Token` header. The connector compares it
with the secret in constant time, and refuses a webhook with no header or another value. It does
not read GitLab's newer signing token, `webhook-signature`. A webhook of another kind, such as a
push or a note on a merge request, is accepted with no delivery.

## Reports

A report posts its text as a note on the item's issue, with
`POST /projects/:id/issues/:iid/notes`. A finished run's link goes on a line of its own after the
text. The note's last line is the mark `<!-- sous -->`, so its own Note Hook and its poll give
`bot: true`, whoever the token's user is. A report whose item is not `gitlab:<project>#<iid>` fails
with a sentence.

## GitLab's documentation

The recordings in `recordings/` follow these pages, field for field where the connector reads a
field:

- Events API: https://docs.gitlab.com/api/events/
- Resource label events API: https://docs.gitlab.com/api/resource_label_events/
- Issues API, the list and its `updated_after` and `iids[]`: https://docs.gitlab.com/api/issues/
- Notes API, creating an issue note: https://docs.gitlab.com/api/notes/
- Markdown, HTML comments are hidden when rendered: https://docs.gitlab.com/user/markdown/
- Webhooks, the `X-Gitlab-Token` header: https://docs.gitlab.com/user/project/integrations/webhooks/
- Webhook events, Issue and Comment events:
  https://docs.gitlab.com/user/project/integrations/webhook_events/
- Project access tokens and their bot users:
  https://docs.gitlab.com/user/project/settings/project_access_tokens/
- Pagination, `page`, `per_page` and `x-next-page`: https://docs.gitlab.com/api/rest/
- GitLab.com's rate limits: https://docs.gitlab.com/user/gitlab_com/rate_limits/
