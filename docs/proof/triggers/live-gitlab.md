# Live story: GitLab

Status: waiting for the owner, 2026-12-13. No token and no test project exist yet. The overseer
runs it once they do.

> Part 2 of design section 14: a ticket gets a label, one run starts, and the ticket shows started,
> then finished with the pull request's link.

On GitLab the pull request is a merge request. The story uses a throwaway project and your own
personal access token, so your own label and your own comment start the runs, and sous's notes,
posted as you, are told apart by their hidden mark. Part A polls. Part B, which needs a public address for the sous
server, receives webhooks and shows that a report's own note starts nothing.

## What to create on GitLab

1. A new private project, such as `<you>/sous-live-gitlab`, with a README, so it has a default
   branch.
2. A label `sous` in it: Manage, Labels, New label.
3. An issue titled `Live story: add a line`, with no label.
4. A personal access token: your avatar, Edit profile, Access tokens, Add new token. Scopes:
   `api` and `write_repository`. Expiry: 7 days.

## The project

Clone the project and add three files.

`.sous/triggers.yaml`:

```yaml
triggers:
  issues-labeled:
    connector: /path/to/sous/packages/connector-gitlab
    settings:
      project: <you>/sous-live-gitlab
    secrets: [GITLAB_TOKEN]
    poll: 30s
    when:
      kind: labeled
      fields.label: sous
    workflow: live-mr
    inputs:
      ticket: "{{ item }}"
    report:
      to: source
      link: mr_url
```

`/path/to/sous` is this repository, after `pnpm build`. Once `@sous-run/connector-gitlab` is on
npm, `"@sous-run/connector-gitlab@<version>"` works in its place. For a self-managed GitLab, add
`api: https://<your host>/api/v4` to the settings.

`.sous/workflows/live-mr.yaml`:

```yaml
name: live-mr
description: Open a merge request for the issue that started the run.
inputs:
  ticket: { type: string, required: true }
results:
  mr_url: open-mr/mr-url.txt
steps:
  - id: open-mr
    script: .sous/scripts/open-mr.sh
    secrets: [GITLAB_TOKEN]
    outputs:
      mr-url.txt: The merge request's address.
```

`.sous/scripts/open-mr.sh`:

```sh
#!/bin/sh
set -eu
project="<you>/sous-live-gitlab"
iid="${SOUS_INPUT_TICKET##*#}"
branch="live-$SOUS_RUN_ID"
git switch -c "$branch"
echo "A line for issue $iid." >> live.txt
git add live.txt
git -c user.name=sous -c user.email=sous@example.com commit -m "A line for issue $iid."
git push "https://oauth2:$GITLAB_TOKEN@gitlab.com/$project.git" "$branch"
id=$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "$project")
curl --fail --silent --show-error --request POST \
  --header "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  --data-urlencode "source_branch=$branch" \
  --data-urlencode "target_branch=main" \
  --data-urlencode "title=A line for issue $iid" \
  --data-urlencode "description=Closes #$iid." \
  "https://gitlab.com/api/v4/projects/$id/merge_requests" \
  | node -e 'let t="";process.stdin.on("data",(c)=>t+=c).on("end",()=>console.log(JSON.parse(t).web_url))' \
  > "$SOUS_OUT/mr-url.txt"
```

Set `target_branch` to the project's default branch if it is not `main`. Make the script
runnable, commit the three files and push them, since the run starts from the remote's default
branch:

```sh
chmod +x .sous/scripts/open-mr.sh
git add .sous && git commit -m "The live story's trigger and workflow." && git push
```

## The secrets file

Add one line to `~/.sous/secrets.env`, and keep the file readable by you alone:

```
GITLAB_TOKEN=glpat-...
```

```sh
chmod 600 ~/.sous/secrets.env
```

## Part A: poll

Run each command in the project folder.

| Step | Command or action | What it shows when it works |
|---|---|---|
| 1 | `sous connector check /path/to/sous/packages/connector-gitlab` | Each of the kit's checks passes. |
| 2 | `sous serve` in a terminal of its own | The server's address. |
| 3 | `sous trigger on issues-labeled` | The trigger is on. |
| 4 | `sous trigger log issues-labeled`, after 30 seconds | One `baseline` line. No run starts. |
| 5 | On GitLab, add the label `sous` to the issue | |
| 6 | `sous trigger log issues-labeled`, within a minute | Your own label starts the run: a line for the `labeled` delivery, with the actor your username, its id `label-<n>`, its item `gitlab:<you>/sous-live-gitlab#1`, the outcome `started` and the run's id. |
| 7 | `sous status <run>` | The run is `done`, with the result `mr_url`. |
| 8 | The issue on GitLab | A note by you that says the run started, then one that says it finished, with the merge request's link on its own line. Neither shows the mark. Edit on either note shows `<!-- sous -->` as its last line. |
| 9 | The merge request on GitLab | One merge request, `A line for issue 1`. |
| 10 | Wait two polls, then `sous trigger log issues-labeled` | A line for each report note, a `commented` delivery with the outcome `bot`, though you are its author, and no run. No new `labeled` line: the poll gave the event once. |
| 11 | Stop `sous serve`. Remove the label and add it again. Start `sous serve` | The log gives an `unlabeled` delivery as `filtered` and a `labeled` one as `started`, each once. That is the restart. |
| 12 | `sous trigger off issues-labeled` | The trigger is off. |

## Part B: webhooks

This part needs a public address for the sous server. A tunnel such as
`cloudflared tunnel --url http://127.0.0.1:<port of sous serve>` gives one.

1. Add a line to `~/.sous/secrets.env`, with a long random text:

   ```
   GITLAB_WEBHOOK_SECRET=<random text>
   ```

2. Add a second trigger to `.sous/triggers.yaml`. It has no `poll`, so it receives webhooks:

   ```yaml
     comment-go:
       connector: /path/to/sous/packages/connector-gitlab
       settings:
         project: <you>/sous-live-gitlab
       secrets: [GITLAB_WEBHOOK_SECRET, GITLAB_TOKEN]
       when:
         kind: commented
         fields.comment: go
       workflow: live-mr
       inputs:
         ticket: "{{ item }}"
       report:
         to: source
         link: mr_url
   ```

   The trigger needs no `user` setting. You comment `go` yourself, and the reports' notes, which
   are yours too, carry the mark. Set `user` only when you give sous an account of its own.

3. `sous trigger on comment-go`, then `sous trigger list`. It prints the trigger's address.
4. On GitLab, Settings, Webhooks, Add new webhook: the tunnel's address followed by the trigger's
   path, the secret token of step 1, and the triggers Issues events and Comments.

| Step | Action | What it shows when it works |
|---|---|---|
| 5 | The webhook's Test button, Issues events | GitLab shows the answer 202. The test's delivery, if it maps to one, is not `started`. |
| 6 | Comment `go` on the issue, as yourself | `sous trigger log comment-go` gives a `commented` delivery, `started`. Its id is `note-<n>`, the note's id in its address, `#note_<n>`. |
| 7 | The issue | The started and finished notes, with the new merge request's link. |
| 8 | `sous trigger log comment-go` | The Note Hooks of the run's own notes, by you with the mark, give `bot`, and no run. |
| 9 | The webhook's Recent events, Resend request on the `go` comment | The log gives `duplicate`. |
| 10 | Change the webhook's secret token on GitLab, and comment `go` again | GitLab's Recent events show 401, and the log gives `refused`. |

## When it is done

Revoke the token, delete the webhook and the project, turn the triggers off, and remove the two
lines from `~/.sous/secrets.env`. Record here the date, the sous commit, and what each step showed.
