# Live story: ClickUp

Waiting for the owner, 2026-12-13. No ClickUp token or test workspace was at hand when the
connector was built, so these steps have not run yet.

The story is part 2 of the gates in `docs/features/triggers/DESIGN.md` section 14: a task gets a
label, one run starts, and the task shows started, then finished with the pull request's link. In
ClickUp a label is a tag.

## What to create on ClickUp

1. A workspace you can test in. Its id is the number after `app.clickup.com/` in its address.
2. In it, a space and a list, such as `sous test`. Note the list's id, the number after `/li/` in
   the list's address.
3. The tag `sous` in that space.
4. Your own personal API token, from Settings, Apps: `pk_...`. The story uses your own token,
   as a person on one machine would, so no setting names it as sous's.
5. A public `https` address that reaches the sous server, such as a tunnel to it.

## What to have on the machine

- sous built from this branch, and its server running.
- A project on GitHub, cloned, with a workflow `implement-ticket` that opens a pull request and
  names its address under `results` as `pr_url`. The workflow takes the input `ticket`.

## Steps

1. Add the token to `~/.sous/secrets.env`:

   ```
   CLICKUP_TOKEN=pk_...
   ```

2. Add the trigger to the project's `.sous/triggers.yaml`, with the connector from this branch's
   folder, and commit it:

   ```yaml
   triggers:
     clickup-sous:
       connector: /path/to/sous/packages/connector-clickup
       settings:
         team: "<workspace id>"
       secrets: [CLICKUP_TOKEN, CLICKUP_WEBHOOK_SECRET]
       when:
         kind: labeled
         fields.label: sous
       workflow: implement-ticket
       inputs:
         ticket: "{{ item }}"
       report:
         to: source
         link: pr_url
   ```

3. Turn it on, and read its address:

   ```sh
   sous trigger on clickup-sous
   sous trigger list
   ```

   `sous trigger list` shows the trigger on, with its address `/hooks/<project>/clickup-sous`.

4. Create the webhook on the list, with the public address in front of that path:

   ```sh
   curl -s -X POST "https://api.clickup.com/api/v2/team/<workspace id>/webhook" \
     -H "Authorization: pk_..." -H "Content-Type: application/json" \
     -d '{"endpoint": "https://<public address>/hooks/<project>/clickup-sous",
          "events": ["taskCreated", "taskUpdated", "taskStatusUpdated", "taskTagUpdated",
                     "taskAssigneeUpdated", "taskCommentPosted"],
          "list_id": <list id>}'
   ```

   It answers `{"id": ..., "webhook": {..., "secret": "..."}}`. Add the secret to
   `~/.sous/secrets.env`:

   ```
   CLICKUP_WEBHOOK_SECRET=<webhook.secret>
   ```

5. Check the setup with `sous doctor`. It shows the trigger's connector answers `describe` and
   both secrets are in the file.

6. In the list, create the task `Add a dark theme`, with a line of text, and no tag yet.
   `sous trigger log clickup-sous` shows the `opened` delivery, filtered, since its kind is not
   `labeled`, and no run.

7. Give the task the tag `sous`. Within seconds:
   - `sous trigger log clickup-sous` shows one `labeled` delivery that started a run, and its
     duplicate from `taskUpdated` dropped as `duplicate`.
   - `sous status` shows the run.
   - The task shows a comment from you saying the run started, with `Reported by sous.` as its
     last line. Your own tag started the run although the token is yours.

8. Let the run finish. The task shows a second comment, that the run finished, with the pull
   request's address on the line before `Reported by sous.`

9. `sous trigger log clickup-sous` shows the two comments' deliveries as `bot`, by their last
   line, and no second run.

10. Check how close the report's comment and the task's update are, with the task's id from its
    address:

    ```sh
    curl -s -H "Authorization: pk_..." https://api.clickup.com/api/v2/task/<task id> \
      | jq .date_updated
    curl -s -H "Authorization: pk_..." https://api.clickup.com/api/v2/task/<task id>/comment \
      | jq '.comments[0] | {date, comment_text}'
    ```

    The newest comment ends with `Reported by sous.`, and its `date` is within 2000 of
    `date_updated`. The poll counts on that window. Write down the difference in the result.

11. Post a comment of your own on the task, such as `Looks good.` The log shows a `commented`
    delivery, filtered, not `bot`, since it lacks the mark.

## What else to check while it runs

- Remove the tag `sous`. The log shows an `unlabeled` delivery, filtered. This checks the shape
  of a removed tag, which ClickUp's pages do not show.
- Move the task to a closed status, then back. The log shows `closed`, then `reopened`.
- Check which way the task list turns, with at least two tasks updated at different times:

  ```sh
  list="https://api.clickup.com/api/v2/team/<workspace id>/task?order_by=updated&page=0"
  curl -s -H "Authorization: pk_..." "$list" \
    | jq '[.tasks[0].date_updated, .tasks[-1].date_updated]'
  curl -s -H "Authorization: pk_..." "$list&reverse=true" \
    | jq '[.tasks[0].date_updated, .tasks[-1].date_updated]'
  ```

  The first answer's first time is the larger, newest first. The second answer's first time is
  the smaller, oldest first. The connector reads them that way.
- Turn the trigger off, add `poll: 1m` and `when: { labels: { contains: sous } }`, with no
  `kind`, turn it on, and wait a minute for the baseline. Create a second task with the tag
  `sous`. Within a minute the log shows an `opened` delivery that started a run. Each report's
  comment on it then gives an `updated` delivery as `bot`, and no second run starts. Then edit
  the task's name yourself. The next poll gives an `updated` delivery that is not a bot's, and it
  starts a run, since the filter has no kind. This checks the poll's cursor and its report check.

## Result

Not run yet.
