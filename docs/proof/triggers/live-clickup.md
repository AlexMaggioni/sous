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
4. A personal API token, from Settings, Apps: `pk_...`.
5. A public `https` address that reaches the sous server, such as a tunnel to it.

## What to have on the machine

- sous built from this branch, and its server running.
- A project on GitHub, cloned, with a workflow `implement-ticket` that opens a pull request and
  names its address under `results` as `pr_url`. The workflow takes the input `ticket`.

## Steps

1. Learn the token's user id:

   ```sh
   curl -s -H "Authorization: pk_..." https://api.clickup.com/api/v2/user
   ```

   It shows `{"user": {"id": ..., "username": ...}}`. Keep `user.id`.

2. Add the token to `~/.sous/secrets.env`:

   ```
   CLICKUP_TOKEN=pk_...
   ```

3. Add the trigger to the project's `.sous/triggers.yaml`, with the connector from this branch's
   folder, and commit it:

   ```yaml
   triggers:
     clickup-sous:
       connector: /path/to/sous/packages/connector-clickup
       settings:
         team: "<workspace id>"
         user: <user id>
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

4. Turn it on, and read its address:

   ```sh
   sous trigger on clickup-sous
   sous trigger list
   ```

   `sous trigger list` shows the trigger on, with its address `/hooks/<project>/clickup-sous`.

5. Create the webhook on the list, with the public address in front of that path:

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

6. Check the setup with `sous doctor`. It shows the trigger's connector answers `describe` and
   both secrets are in the file.

7. In the list, create the task `Add a dark theme`, with a line of text, and no tag yet.
   `sous trigger log clickup-sous` shows the `opened` delivery, filtered, since its kind is not
   `labeled`, and no run.

8. Give the task the tag `sous`. Within seconds:
   - `sous trigger log clickup-sous` shows one `labeled` delivery that started a run, and its
     duplicate from `taskUpdated` dropped as `duplicate`.
   - `sous status` shows the run.
   - The task shows a comment from the token's user saying the run started.

9. Let the run finish. The task shows a second comment, that the run finished, with the pull
   request's address on its last line.

10. `sous trigger log clickup-sous` shows the two comments' deliveries as `bot`, and no second run.

## What else to check while it runs

- Remove the tag `sous`. The log shows an `unlabeled` delivery, filtered. This checks the shape
  of a removed tag, which ClickUp's pages do not show.
- Move the task to a closed status, then back. The log shows `closed`, then `reopened`.
- Turn the trigger off, add `poll: 1m` and `when: { kind: opened, labels: { contains: sous } }`,
  turn it on, and wait a minute for the baseline. Create a second task with the tag `sous`. Within
  a minute the log shows an `opened` delivery that started a run. This checks the poll's order and
  its cursor.

## Result

Not run yet.
