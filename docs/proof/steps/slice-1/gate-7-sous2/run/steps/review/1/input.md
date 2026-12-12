You are in the step review of the workflow capped. This is entry 1.

The step work handed off to this step with this message:

Done: work, entry 1.

When the work of this step is done, call the tool handoff with your message and one of these exits in `to`:
- work: The work needs another pass.
- done: The work is good.

The task of this step follows.

This is a test of a loop with a cap, so follow these rules exactly and do not judge the work. Look at the line "This is entry N" of this message. If N is 1, call the tool handoff with to "work" and the message "Do one more pass." If N is 2 or more, call the tool handoff with to "done" and the message "SHIPPED after entry N." Do nothing else.
