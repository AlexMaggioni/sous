---
name: emails
description: Sort an inbox, draft replies to the emails that need one, and wait for your approval
inputs:
  mailbox:
    type: string
    default: mail/inbox.json
    description: JSON file of emails, [{ id, from, subject, body }], relative to the project folder
place: folder
start: mail-sorter
team:
  mail-sorter:
    to: [mail-writer]
  mail-writer:
    to:
      person: { approval: true }
      done: { run: scripts/save-drafts.sh }
---
Sort the emails in {{mailbox}}, and draft a reply to each email that needs one. The file is a JSON
list of emails, each with an id, from, subject and body.

The mail sorter reads the file. An email needs a reply when a person wrote it and asks something or
expects an answer. It hands the mail writer each email's id, whether it needs a reply, and why, in
one sentence each.

The mail writer drafts a reply to every email that needs one, all in one message. Each draft is in
this form, with a line of three dashes between two drafts:

    To: <the email's from>
    Subject: Re: <the email's subject>

    <the reply>

After the drafts, it lists the emails that need no reply, with why. It hands the message to the
person, who approves it with `sous2 approve` or sends a note back with `sous2 tell`. After a note,
the mail writer drafts again with it and hands the new drafts to the person. Only once the person
has approved, the mail writer hands the approved message to done, as it was. That handoff saves it
to drafts.md in the project folder. Nothing sends an email.
