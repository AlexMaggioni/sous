# Live story: Jira

Waiting for the owner, as of 2026-12-13. No Jira site or token was used to write it.

This is part 2 of gate 14 for `@sous-run/connector-jira`: an issue gets a label, one run starts,
and the issue shows started, then finished with the pull request's link. It runs once by polling,
and once more by webhook if a public address is at hand.

## What to create

1. A Jira Cloud site you can use for tests, such as `https://<you>-sous-test.atlassian.net`, and
   in it a project with the key `SOUS`. Any project type works. In the project's releases, add
   the versions `1.2` and `1.3`.
2. An API token for your own Atlassian account at
   https://id.atlassian.com/manage-profile/security/api-tokens.
3. A test repository on GitHub that you can push to and open pull requests on, cloned to a folder
   such as `~/jira-story`, with `gh` signed in.

## Secrets

Add these lines to `~/.sous/secrets.env`:

```
JIRA_EMAIL=<your Atlassian email>
JIRA_API_TOKEN=<the API token>
JIRA_WEBHOOK_SECRET=<a long random text, for the webhook part>
```

## The workflow

In `~/jira-story`, save `.sous/workflows/jira-story.yaml`. Its one script step opens a pull
request for the issue and saves its address, so no agent runs:

```yaml
name: jira-story
inputs:
  ticket: { required: true }
  title: { required: true }
results:
  pr_url: open-pr/pr-url.txt
steps:
  - id: open-pr
    run: |
      key="${SOUS_INPUT_TICKET#jira:}"
      git switch -c "story/$key"
      echo "$SOUS_INPUT_TITLE" > "story-$key.txt"
      git add "story-$key.txt"
      git commit -m "Story for $key"
      git push -u origin "story/$key"
      gh pr create --fill --head "story/$key" > "$SOUS_OUT/pr-url.txt"
    outputs:
      pr-url.txt: The pull request's address.
```

## The trigger, by polling

Save `.sous/triggers.yaml`, with your site's address:

```yaml
triggers:
  jira-label:
    connector: "@sous-run/connector-jira@0.2.0"
    settings:
      site: https://<you>-sous-test.atlassian.net
      project: SOUS
    secrets: [JIRA_EMAIL, JIRA_API_TOKEN]
    poll: 30s
    when:
      kind: labeled
      fields.label: sous
    workflow: jira-story
    inputs:
      ticket: "{{ item }}"
      title: "{{ title }}"
    report:
      to: source
      link: pr_url
```

Commit both files and push them, since a run starts from the remote's default branch.

## Steps

| Step | Command or action | What it shows |
|---|---|---|
| 1 | `sous check` in `~/jira-story` | The workflow and the trigger file pass. |
| 2 | `sous trigger on jira-label` | The trigger is on. `sous doctor` finds the three secrets. |
| 3 | Wait 30 seconds, then `sous trigger log jira-label` | One `baseline` line, and no run. |
| 4 | In Jira, create the issue "Story one" in `SOUS`. | Within a minute the log shows an `opened` delivery that matched nothing. |
| 5 | Add the label `sous` to the issue. | Within a minute the log shows a `labeled` delivery that started one run. `sous list` shows the run. |
| 6 | Open the issue in Jira. | A comment by your account says the run started. A second comment says it finished, with the pull request's link. Each ends with the line "Reported by sous." |
| 7 | `sous trigger log jira-label` | The `labeled` delivery from step 5 was yours, not a bot's, and started the run. The two comments came back as `commented` deliveries from a bot, by their last line, and started nothing. |
| 8 | Remove the label `sous`, then add it again. | One `unlabeled` and one `labeled` delivery. The second run starts only after the first has ended. |
| 9 | `sous serve --stop`, add a comment in Jira, then `sous serve --no-open`. | The next poll gives the comment once. `sous trigger log` shows one `commented` line for it. |
| 10 | In one edit, set the issue's Fix versions to `1.2` and `1.3`. | Within a minute the log shows two `updated` deliveries, `history:<id>:Fix Version` and `history:<id>:Fix Version:2`, once each. |

## The webhook part

This needs a public address in front of sous, such as a tunnel.

1. Turn the polling trigger off with `sous trigger off jira-label`.
2. Add a second trigger without `poll`. Leave out `account`, since the token is your own and your
   own labels must start runs:

   ```yaml
     jira-hook:
       connector: "@sous-run/connector-jira@0.2.0"
       settings:
         site: https://<you>-sous-test.atlassian.net
       secrets: [JIRA_WEBHOOK_SECRET, JIRA_EMAIL, JIRA_API_TOKEN]
       when:
         kind: labeled
         fields.label: sous
       workflow: jira-story
       inputs:
         ticket: "{{ item }}"
         title: "{{ title }}"
       report:
         to: source
         link: pr_url
   ```

3. Commit, push, and run `sous trigger on jira-hook`. `sous trigger list` prints its address.
4. In Jira, go to Settings, System, WebHooks, and create a webhook. Its URL is the public address
   of that path with `?secret=<the value of JIRA_WEBHOOK_SECRET>` after it. Its events are Issue
   created and updated, and Comment created. Its JQL is `project = SOUS`.
5. Create an issue and add the label `sous`. The log shows the `labeled` delivery at once, and
   one run starts. The issue gets the started and the finished comments, as in step 6, and their
   webhooks start nothing.
6. Change one character of the secret in the webhook's URL in Jira and add a label again. The log
   shows the request `refused`, and no run starts.
7. Put the secret back. Run `sous trigger on jira-label` again, so both triggers are on. In one
   edit, set the Fix versions of a new issue to `1.2` and `1.3`. The `jira-hook` log and, within
   a minute, the `jira-label` log each show `history:<id>:Fix Version` and
   `history:<id>:Fix Version:2`, once each, with the same `<id>`. Then check the order the
   connector assumes: open the webhook's request in the tunnel's request inspector (ngrok's is at
   http://localhost:4040), and `https://<you>-sous-test.atlassian.net/rest/api/3/issue/<key>/changelog`
   in a browser. The items of that change list `1.2` and `1.3` in the same order in both.

## Result

Not run yet.
