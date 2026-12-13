# Live story: Linear

Status: waiting for the owner, 2026-12-13. No Linear key and no test team exist yet. The overseer
runs it once they do.

> Part 2 of design section 14: a ticket gets a label, one run starts, and the ticket shows started,
> then finished with the pull request's link.

The story uses a throwaway Linear team and a throwaway GitHub repository, where the run opens its
pull request. Part A polls. Part B, which needs a public address for the sous server, receives
webhooks and shows that a report's own comment starts nothing. The key is your own the whole time,
and your own label and comments start runs.

## What to create

On Linear:

1. A team for the story, such as `Sous Live` with the key `SL`: Settings, Teams, Create team.
2. A label `sous` in that team: the team's settings, Labels, New label.
3. An issue in that team titled `Live story: add a line`, with no label. Its identifier is
   `SL-1` below.
4. A personal API key, in [Security & access](https://linear.app/settings/account/security).
   Name it `sous live story`. Revoke it when the story is done.

On GitHub:

5. A new private repository, such as `<you>/sous-live-linear`, with a README, so it has a default
   branch.
6. A fine-grained personal access token that reaches that repository alone, with Contents and Pull
   requests read and write, and an expiry of 7 days.

## The project

Clone the GitHub repository and add three files.

`.sous/triggers.yaml`:

```yaml
triggers:
  linear-labeled:
    connector: /path/to/sous/packages/connector-linear
    settings:
      team: SL
    secrets: [LINEAR_API_KEY]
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

`/path/to/sous` is this repository, after `pnpm build`. Once `@sous-run/connector-linear` is on
npm, `"@sous-run/connector-linear@<version>"` works in its place.

`.sous/workflows/live-pr.yaml`:

```yaml
name: live-pr
description: Open a pull request for the Linear issue that started the run.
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
issue="${SOUS_INPUT_TICKET#linear:}"
branch="live-$SOUS_RUN_ID"
git switch -c "$branch"
echo "A line for $issue." >> live.txt
git add live.txt
git -c user.name=sous -c user.email=sous@example.com commit -m "A line for $issue."
git push "https://x-access-token:$GITHUB_TOKEN@github.com/<you>/sous-live-linear.git" "$branch"
GH_TOKEN="$GITHUB_TOKEN" gh pr create --repo <you>/sous-live-linear --head "$branch" \
  --title "A line for $issue" --body "For $issue." > "$SOUS_OUT/pr-url.txt"
```

Make the script runnable, commit the three files and push them, since the run starts from the
remote's default branch:

```sh
chmod +x .sous/scripts/open-pr.sh
git add .sous && git commit -m "The live story's trigger and workflow." && git push
```

## The secrets file

Add two lines to `~/.sous/secrets.env`, and keep the file readable by you alone:

```
LINEAR_API_KEY=lin_api_...
GITHUB_TOKEN=github_pat_...
```

```sh
chmod 600 ~/.sous/secrets.env
```

## Part A: poll

Run each command in the project folder.

| Step | Command or action | What it shows when it works |
|---|---|---|
| 1 | `sous connector check /path/to/sous/packages/connector-linear` | Each of the kit's checks passes. |
| 2 | `sous serve` in a terminal of its own | The server's address. |
| 3 | `sous trigger on linear-labeled` | The trigger is on. |
| 4 | `sous trigger log linear-labeled`, after 30 seconds | One `baseline` line. No run starts. |
| 5 | In Linear, add the label `sous` to `SL-1` | |
| 6 | `sous trigger log linear-labeled`, within a minute | A line for the `labeled` delivery, its item `linear:SL-1`, the outcome `started` and the run's id. |
| 7 | `sous status <run>` | The run is `done`, with the result `pr_url`. |
| 8 | `SL-1` in Linear | A comment from you that says the run started, then one that says it finished, with the pull request's link. Each ends with the line `Reported by sous.` |
| 9 | The pull request on GitHub | One pull request, `A line for SL-1`. |
| 10 | Wait two polls, then `sous trigger log linear-labeled` | The two report comments give `commented` deliveries marked `bot`, since each ends with the mark, and no run. Your own label gave a run although the key is yours. The label gave its delivery once. |
| 11 | Stop `sous serve`. Remove the label and add it again. Start `sous serve` | The log gives an `unlabeled` delivery as `filtered` and a `labeled` one as `started`, each once. That is the restart. |
| 12 | Create a new issue in `SL`, then wait one poll and run `sous trigger log linear-labeled` | One `opened` delivery for the new issue, as `filtered`, and no `updated` delivery for it. The history entry Linear makes with the issue gives nothing. |
| 13 | Run the curl command below for each query in `packages/connector-linear/src/connector.ts` (`SousLatest`, `SousIssues`, `SousHistory`, `SousLabels`, `SousComments`), with its variables | Each answer has data and no `errors`. Write down the `x-complexity` header Linear gives for each, the query's complexity. Each must be under 10,000, and near the README's figure. If no such header comes, write that down. |
| 14 | `sous trigger off linear-labeled` | The trigger is off. |

The command for step 13, with `QUERY` set to the query's text and `VARS` to its variables as JSON,
such as `{"team":"SL","since":"2026-12-01T00:00:00.000Z","page":null}`:

```sh
jq -n --arg query "$QUERY" --argjson variables "$VARS" '{query: $query, variables: $variables}' |
  curl -sS -D - https://api.linear.app/graphql -H "authorization: $LINEAR_API_KEY" \
    -H 'content-type: application/json' --data @-
```

## Part B: webhooks

This part needs a public address for the sous server, and a Linear workspace admin. A tunnel such
as `cloudflared tunnel --url http://127.0.0.1:<port of sous serve>` gives the address.

1. Add a second trigger to `.sous/triggers.yaml`. It has no `poll`, so it receives webhooks:

   ```yaml
     linear-go:
       connector: /path/to/sous/packages/connector-linear
       settings:
         team: SL
       secrets: [LINEAR_WEBHOOK_SECRET, LINEAR_API_KEY]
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

2. `sous trigger on linear-go`, then `sous trigger list`. It prints the trigger's address.
3. In Linear's [API settings](https://linear.app/settings/api), under Webhooks, create a webhook:
   the tunnel's address followed by the trigger's path, the data change events Issues and
   Comments, and the team `Sous Live`. Copy its signing secret into `~/.sous/secrets.env`:

   ```
   LINEAR_WEBHOOK_SECRET=lin_wh_...
   ```

| Step | Action | What it shows when it works |
|---|---|---|
| 4 | Comment `go` on `SL-1` from your own account, the key's user | `sous trigger log linear-go` gives a `commented` delivery, `started`. |
| 5 | `SL-1` in Linear | The started and finished comments, with the new pull request's link. |
| 6 | `sous trigger log linear-go` | The webhooks of the run's own comments give `bot`, since each ends with the mark, and no run. |
| 7 | Find your user id with `curl -s https://api.linear.app/graphql -H "Authorization: $LINEAR_API_KEY" -H "content-type: application/json" -d '{"query":"{ viewer { id } }"}'`. Add `user: <that id>` under `settings` of `linear-go`, as if your account were sous's machine account, and comment `go` again | The log gives `bot`, and no run. Remove the `user` line after. |
| 8 | Change `LINEAR_WEBHOOK_SECRET` in `~/.sous/secrets.env` to another text, and comment `go` again | The log gives `refused`: the signature does not match. Put the right secret back after. |

## When it is done

Revoke the Linear key and the GitHub token, delete the webhook, the Linear team and the GitHub
repository, turn the triggers off, and remove the three lines from `~/.sous/secrets.env`. Record
here the date, the sous commit, and what each step showed.
