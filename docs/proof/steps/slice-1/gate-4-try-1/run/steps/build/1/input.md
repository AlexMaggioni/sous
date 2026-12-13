You are in the step build of the workflow fix. This is entry 1.

When the work of this step is done, call the tool handoff with your message. It ends the run, as its result.
When you call handoff, sous runs .sous/scripts/check.sh first. If it fails, you get its output and go on in this turn.

The task of this step follows.

Do these in order, all in this one turn, without ending your turn in between:
1. Call the tool handoff with the message "first try". A check runs first, and it fails.
2. Read the output of the failed check in the reply. It names a file and the line it must hold.
3. Write that file in your folder with that line.
4. Call the tool handoff again with the message "second try".
