# Live story: GitHub

Status:

- Part A (poll): passed on 2026-12-13, against real GitHub, at sous commit 768521d0, and again at
  8f950090, the code 2a merges with. The record is in [Part A: the record](#part-a-the-record).
- Part B (webhooks): waiting for the owner. It needs a public address for this laptop, and no
  tunnel is installed.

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
| 6 | `sous trigger log issues-labeled`, within a minute | A line for the delivery, with the outcome `started` and the run's id. With `--json`, its item is `github:<you>/sous-live-github#1`. The run's `event.json` gives the kind `labeled` and the actor, your login with `bot: false`. |
| 7 | `sous status <run>` | The run is `done`, with the result `pr_url`. |
| 8 | The issue on GitHub | A comment that says the run started, then one that says it finished, with the pull request's link. The `<!-- sous -->` mark does not show. |
| 9 | The pull request on GitHub | One pull request, `A line for issue 1`. |
| 10 | Wait two polls, then `sous trigger log issues-labeled` | No new line: the poll gave the event once. |
| 11 | Stop `sous serve`. Remove the label and add it again. Start `sous serve` | The log gives an `unlabeled` delivery as `filtered` and a `labeled` one as `started`, each once. That is the restart. |
| 12 | `sous trigger off issues-labeled` | The trigger is off. |

## Part A: the record

Part A passed on 2026-12-13 at sous commit 768521d0 (branch `2a-live-github`), on macOS. The
repository was `AlexMaggioni/sous-live-github` (private), and the token was the owner's own `gh`
token (scopes `repo`, `workflow`, `read:org`, `gist`), so the label, the reports and the pull
requests all come from the account `AlexMaggioni`. No agent ran and no model was used: the
workflow is one script step.

Steps 1 to 12 ran once by hand on issue #1. Then
[`live-github-part-a.sh`](live-github-part-a.sh) ran the whole of part A twice with no agent, each
time on a new issue: [`live-github-part-a.log`](live-github-part-a.log) (issue #13) and
[`live-github-part-a-pass-2.log`](live-github-part-a-pass-2.log) (issue #16). Each pass gave
79 checks and no failure. A third pass, at 8f950090 after the last changes to the code it runs,
gave 79 checks and no failure too:
[`live-github-part-a-final.log`](live-github-part-a-final.log) (issue #19). To run it again:

```sh
GITHUB_TOKEN=... LIVE_REPO=AlexMaggioni/sous-live-github bash docs/proof/triggers/live-github-part-a.sh
```

It makes a fresh HOME and sous home in a temporary folder, with the token in that home's
`secrets.env` (mode 600) and nowhere else on disk, and a server on a free port. It labels the issue
with `gh` as the token's account, checks each step against GitHub's API, the delivery log and
`sous status`, prints PASS or FAIL for each check, and exits 1 when one fails. At the end it turns
the trigger off, stops the server, closes the issue and the pull requests, and removes the folder.
Every wait is bounded. A full pass takes about two and a half minutes.

### Differences from the steps above

- The trigger polls every `10s`, the least design 3.1 allows, not `30s`. Step 4 and step 10 wait
  two polls and five seconds, 25 seconds.
- This machine cannot fetch from GitHub with git unattended: https git is refused by the git
  config, and ssh needs a hardware key. So the project's `origin` is a local bare repository whose
  default branch `main` holds the three `.sous` files, and the run starts from it, as in the
  slice proofs. The run's `startCommit` is that branch's commit.
- `open-pr.sh` makes the branch, `live.txt` and the pull request through GitHub's API with `gh`,
  never with `git push` or a token in a URL: `gh api` reads the default branch's commit, creates
  the ref `live-$SOUS_RUN_ID`, puts `live.txt` with the contents API, then `gh pr create` writes
  the address to `$SOUS_OUT/pr-url.txt`, which `results` names `pr_url`. It runs `gh` with
  `GH_TOKEN="$GITHUB_TOKEN"`, from the step's `secrets: [GITHUB_TOKEN]`. The server starts with
  neither `GITHUB_TOKEN` nor `GH_TOKEN` in its environment, so the step gets the token only through
  `secrets`.
- The repository, the label and the issue were made with `gh repo create --private --add-readme`,
  `gh label create` and `gh issue create`. The token is the owner's classic `gh` token, not a
  fine-grained one, since `gh` made the repository with it.
- Step 1 starts a server by itself, since `sous connector check` asks the server and none runs
  yet. The script stops it with `sous serve --stop`, so step 2's `sous serve` is the one the person
  starts. Step 11 stops `sous serve` with SIGINT, as Ctrl-C in its terminal does.

### What each step showed

The lines below are from the walk by hand on issue #1. The two passes of the script gave the same
lines, with their own ids.

1. `sous connector check packages/connector-github` exited 0: `check 1  passed` to `check 7
   passed`, and all 14 recorded cases passed.
2. `sous serve` printed `Serving the page at http://127.0.0.1:59919`, its own free port.
3. `sous trigger on issues-labeled` printed `issues-labeled is on.`, and `sous trigger list` gave
   `issues-labeled  on  connector  workflow live-pr`.
4. After 25 seconds the log held one line and `sous status` said `No runs yet.`:

   ```
   2026-12-13T21:56:15.667Z  issues-labeled  baseline
     The first poll set the cursor and skipped 0 deliveries.
   ```

5. `gh issue edit 1 --add-label sous`, as `AlexMaggioni`. GitHub's event:
   `{"id":39227159000,"event":"labeled","actor":"AlexMaggioni","type":"User","label":"sous"}`.
6. Five seconds later the log gave the delivery, started:

   ```
   2026-12-13T21:56:48.982Z  issues-labeled  39227159000  started  run 20261213-165648-8cef  running
   ```

   Its JSON line has `"item":"github:AlexMaggioni/sous-live-github#1"`. A log line has no actor and
   no kind (see below), so the script checks them on the delivery the line names, which is GitHub's
   event 39227159000 and the run's attached `event.json`: `"kind":"labeled"`,
   `"actor":{"name":"AlexMaggioni","bot":false}`, `"fields":{"label":"sous","state":"open"}`. The
   run's `startCommit` is the bare remote's `main`, and its tags are `sous.item` and
   `sous.delivery` of this delivery.
7. `sous status 20261213-165648-8cef` gave `20261213-165648-8cef  done  issues-labeled: Live story:
   add a line`, with `open-pr  done` and `script step .sous/scripts/open-pr.sh of open-pr.1, exit 0
   in 4733 ms`. With `--json`, `"status":"done"` and
   `"results":[{"name":"pr_url","value":"https://github.com/AlexMaggioni/sous-live-github/pull/2"}]`.
8. The issue got two comments from `AlexMaggioni`. Bodies: `The run started.\n\n<!-- sous -->` at
   21:56:49, a second after the run began and while it worked, then `The run is
   done.\n\nhttps://github.com/AlexMaggioni/sous-live-github/pull/2\n\n<!-- sous -->` at 21:56:55.
   GitHub's HTML of each is `<p dir="auto">The run started.</p>` and `The run is done.` with a link
   to `#2`. The mark does not show.
9. One pull request: #2 `A line for issue 1`, head `live-20261213-165648-8cef`, base `main`, body
   `Closes #1.`, one file `live.txt` with `+A line for issue 1.`.
10. 25 seconds later the log held the same two lines, the run now `done`. GitHub's issue events
    held only the one `labeled` event: the comments and the pull request made no issue event.
11. Ctrl-C stopped `sous serve` and removed `server.json`. The label went off at 21:57:40 and on at
    21:57:43 while the server was down. After `sous serve` started again, the first poll gave:

    ```
    2026-12-13T21:57:49.137Z  issues-labeled  39227213249  filtered
      when kind does not hold.
    2026-12-13T21:57:49.334Z  issues-labeled  39227216219  started  run 20261213-165749-0429  running
    ```

    The run ended `done` with pull request #3, and the issue got its started and done comments.
    Two polls later each delivery still had one line, and there was still one baseline.
12. `sous trigger off issues-labeled` printed `issues-labeled is off.`, `sous trigger list` gave
    `issues-labeled  off`, `on.json` held `[]`, and no line came after it.

### Where the story and the product differ

- Step 6 said the log line gives the delivery's kind and actor, and was reworded after part A to match the product. `sous trigger log` prints the time, the
  trigger, the delivery's id, the outcome, the run and its status, and its JSON line has `item`
  and `title`, but no actor and no kind (`TriggerLogLine` in `packages/sdk/src/triggers.ts`, and
  design 4.4 names none). The actor is on the saved delivery and the run's `event.json`. The
  outcome `started` also shows the actor was not a bot, since design 4.4 gives `bot` first.
- Step 1 starts a server when none runs, on the home's port, before step 2 starts one by hand.

### Left on GitHub for the owner

The token cannot delete a repository (it has no `delete_repo` scope). Every issue and pull request
is closed, and none was merged. Delete the repository `AlexMaggioni/sous-live-github`, which holds:

- issue #1 with pull requests #2 and #3 (the walk by hand);
- issue #4 with pull requests #5 and #6, a first pass of the script before a change to one of its
  checks;
- issue #7 with pull requests #8 and #9, and issue #10 with pull requests #11 and #12, two passes
  before the token pattern in the script was rewritten so the script's own text holds no
  token-like text;
- issue #13 with pull requests #14 and #15 (`live-github-part-a.log`) and issue #16 with
  pull requests #17 and #18 (`live-github-part-a-pass-2.log`);
- a branch `live-<run id>` for each pull request.

The token is the owner's `gh` login, so there is no story token to delete. Part B is still to run.

## Part B: webhooks

Waiting for the owner: this laptop has no public address and no tunnel is installed. The steps
below are as written before part A ran. Its trigger file and secrets come on top of part A's
project. For this machine, the project needs the local bare `origin` and the API `open-pr.sh` of
part A's record.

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
| 6 | Comment `go` on the issue, from your own account | `sous trigger log comment-go` gives a line for the delivery, `started`. Its id is the `X-GitHub-Delivery` of the request on GitHub's page. The run's `event.json` gives the kind `commented`. |
| 7 | The issue | The started and finished comments, with the new pull request's link. |
| 8 | `sous trigger log comment-go` | The webhooks of the run's own comments, from your account with the mark, give `bot`, and no run. |
| 9 | Recent Deliveries, Redeliver on the `go` comment | The log gives `duplicate`. |
| 10 | Change the webhook's secret on GitHub, and comment `go` again | GitHub's page shows 401, and the log gives `refused`. |

## When it is done

Delete the token, the webhook and the repository, turn the triggers off, and remove the two lines
from `~/.sous/secrets.env`. Record here the date, the sous commit, and what each step showed.
