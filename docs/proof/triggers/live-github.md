# Live story: GitHub

Status: waiting for the owner, 2026-12-13. No token and no test repository exist yet. The overseer
runs it once they do.

> Part 2 of design section 14: a ticket gets a label, one run starts, and the ticket shows started,
> then finished with the pull request's link.

The story uses a throwaway repository and a token that reaches it alone. The token is the owner's
own, and the owner adds the label and writes the comments with the same account. Under design
choice 38 that account is not a bot, so its label starts a run. Only the reports' comments, which
end with the `<!-- sous -->` mark, count as a bot's. Part A polls. Part B, which needs a public
address for the sous server, receives webhooks and shows that a report's own comment starts
nothing.

## What to create on GitHub

1. A new private repository, such as `<you>/sous-live-github`, with a README, so it has a
   default branch.
2. A label `sous` in it: Issues, Labels, New label.
3. An issue titled `Live story: add a line`, with no label.
4. A fine-grained personal access token: Settings, Developer settings, Personal access tokens,
   Fine-grained tokens. Repository access: only `<you>/sous-live-github`. Permissions: Issues read
   and write, Contents read and write, Pull requests read and write. Expiry: 7 days.

## The project

Clone the repository and add three files.

`.sous/triggers.yaml`:

```yaml
triggers:
  issues-labeled:
    connector: /path/to/sous/packages/connector-github
    settings:
      repo: <you>/sous-live-github
    secrets: [GITHUB_TOKEN]
    poll: 30s
    when:
      kind: labeled
      fields.label: sous
    workflow: live-pr
    inputs:
      ticket: "{{ item }}"
    report:
      to: source
      link: pr_url
```

`/path/to/sous` is this repository, after `pnpm build`. Once `@sous-run/connector-github` is on
npm, `"@sous-run/connector-github@<version>"` works in its place.

`.sous/workflows/live-pr.yaml`:

```yaml
name: live-pr
description: Open a pull request for the issue that started the run.
inputs:
  ticket: { type: string, required: true }
results:
  pr_url: open-pr/pr-url.txt
steps:
  - id: open-pr
    script: .sous/scripts/open-pr.sh
    secrets: [GITHUB_TOKEN]
    outputs:
      pr-url.txt: The pull request's address.
```

`.sous/scripts/open-pr.sh`:

```sh
#!/bin/sh
set -eu
number="${SOUS_INPUT_TICKET##*#}"
branch="live-$SOUS_RUN_ID"
git switch -c "$branch"
echo "A line for issue $number." >> live.txt
git add live.txt
git -c user.name=sous -c user.email=sous@example.com commit -m "A line for issue $number."
git push "https://x-access-token:$GITHUB_TOKEN@github.com/<you>/sous-live-github.git" "$branch"
GH_TOKEN="$GITHUB_TOKEN" gh pr create --repo <you>/sous-live-github --head "$branch" \
  --title "A line for issue $number" --body "Closes #$number." > "$SOUS_OUT/pr-url.txt"
```

Make the script runnable, commit the three files and push them, since the run starts from the
remote's default branch:

```sh
chmod +x .sous/scripts/open-pr.sh
git add .sous && git commit -m "The live story's trigger and workflow." && git push
```

## The secrets file

Add one line to `~/.sous/secrets.env`, and keep the file readable by you alone:

```
GITHUB_TOKEN=github_pat_...
```

```sh
chmod 600 ~/.sous/secrets.env
```

## Part A: poll

Run each command in the project folder.

| Step | Command or action | What it shows when it works |
|---|---|---|
| 1 | `sous connector check /path/to/sous/packages/connector-github` | Each of the kit's checks passes. |
| 2 | `sous serve` in a terminal of its own | The server's address. |
| 3 | `sous trigger on issues-labeled` | The trigger is on. |
| 4 | `sous trigger log issues-labeled`, after 30 seconds | One `baseline` line. No run starts. |
| 5 | On GitHub, with the account that made the token, add the label `sous` to the issue | |
| 6 | `sous trigger log issues-labeled`, within a minute | A line for the `labeled` delivery, its item `github:<you>/sous-live-github#1`, its actor your login and not a bot, the outcome `started` and the run's id. |
| 7 | `sous status <run>` | The run is `done`, with the result `pr_url`. |
| 8 | The issue on GitHub | A comment that says the run started, then one that says it finished, with the pull request's link. The `<!-- sous -->` mark does not show. |
| 9 | The pull request on GitHub | One pull request, `A line for issue 1`. |
| 10 | Wait two polls, then `sous trigger log issues-labeled` | No new line: the poll gave the event once. |
| 11 | Stop `sous serve`. Remove the label and add it again. Start `sous serve` | The log gives an `unlabeled` delivery as `filtered` and a `labeled` one as `started`, each once. That is the restart. |
| 12 | `sous trigger off issues-labeled` | The trigger is off. |

## Part B: webhooks

This part needs a public address for the sous server. A tunnel such as
`cloudflared tunnel --url http://127.0.0.1:<port of sous serve>` gives one.

1. Add a line to `~/.sous/secrets.env`, with a long random text:

   ```
   GITHUB_WEBHOOK_SECRET=<random text>
   ```

2. Add a second trigger to `.sous/triggers.yaml`. It has no `poll`, so it receives webhooks:

   ```yaml
     comment-go:
       connector: /path/to/sous/packages/connector-github
       secrets: [GITHUB_WEBHOOK_SECRET, GITHUB_TOKEN]
       when:
         kind: commented
         fields.comment: go
       workflow: live-pr
       inputs:
         ticket: "{{ item }}"
       report:
         to: source
         link: pr_url
   ```

   It has no `self` setting, since the token is your own and your own comment must start a run.
   The run's reports come from your account too, and the mark tells them apart.

3. `sous trigger on comment-go`, then `sous trigger list`. It prints the trigger's address.
4. On GitHub, Settings, Webhooks, Add webhook: the tunnel's address followed by the trigger's
   path, content type `application/json`, the secret of step 1, and the events Issues and Issue
   comments.

| Step | Action | What it shows when it works |
|---|---|---|
| 5 | GitHub's webhook page, Recent Deliveries | The `ping` answered 202. |
| 6 | Comment `go` on the issue, from your own account | `sous trigger log comment-go` gives a `commented` delivery, `started`. Its id is the `X-GitHub-Delivery` of the request on GitHub's page. |
| 7 | The issue | The started and finished comments, with the new pull request's link. |
| 8 | `sous trigger log comment-go` | The webhooks of the run's own comments, from your account with the mark, give `bot`, and no run. |
| 9 | Recent Deliveries, Redeliver on the `go` comment | The log gives `duplicate`. |
| 10 | Change the webhook's secret on GitHub, and comment `go` again | GitHub's page shows 401, and the log gives `refused`. |

## When it is done

Delete the token, the webhook and the repository, turn the triggers off, and remove the two lines
from `~/.sous/secrets.env`. Record here the date, the sous commit, and what each step showed.
