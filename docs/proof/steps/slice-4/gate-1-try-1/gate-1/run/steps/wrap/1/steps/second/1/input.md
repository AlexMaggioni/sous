You are in the step second of the workflow inner. This is entry 1.

The step first handed off to this step with this message:

FIRST-DONE

Before you hand off, save these files in /private/var/folders/5t/9bc4mrss4qx8rxmkdn1sy_1r0000gn/T/sous-qa4-gate-1.gSfQdH/home/worktrees/20261212-162320-d8d4/.sous/out/20261212-162320-d8d4/wrap.1_second.1:
- result.txt: One line with a code.

You may start helpers in this step, at most 8.

When the work of this step is done, call the tool handoff with your message. It ends the workflow inner, as its result.

The task of this step follows.

1. Run the shell command "bash nap.sh" with your shell tool, in the foreground, and wait until it ends. It takes about 40 seconds. If your shell call was cut off before it ended, do not run it again: go on with step 2.
2. Save the file result.txt in the folder your message names for saving, with the one line CODE-1205131722 and nothing else.
3. Call the tool handoff with the message "SECOND-DONE: the code is saved in result.txt."
