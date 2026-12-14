# Examples

Each example is a project folder with a `.sous` folder:

- `.sous/workflows/` holds the workflows, YAML files made of steps.
- `.sous/agents/` holds the agents the steps name, Markdown files with frontmatter.
- `.sous/scripts/` holds the scripts the steps run, each with a comment at its top that says what
  it checks or does.
- `.sous/triggers.yaml`, in `implement-ticket`, starts a workflow when a ticket changes.

To use one in your project, copy its `.sous` folder into the project and commit it. sous runs a
copy of each script from the commit the run starts from, and a run in a worktree has only the
committed files. A test of sous checks that each workflow and agent here passes `sous check`.

## textkit

`textkit/` is a small Node library with two known bugs, three tickets and an inbox. Its workflows
are the two that `sous init` writes, `ticket` and `wrap-up`, and two more, `emails` and `factory`.
The agents of `emails` and `factory` run on haiku, to keep the runs cheap.

Set up a copy first, since a run in a worktree needs a git repository to branch from:

```sh
examples/setup-textkit.sh ~/textkit
cd ~/textkit
sous check ticket
```

### The ticket workflow

`ticket.yaml` is the workflow `sous init` writes, with its agents `planner`, `implementer` and
`reviewer` and the script `.sous/scripts/tests.sh`. A planner writes `plan.md`, and the run waits
for you to approve the plan. An implementer builds it and commits on the run's branch. Its handoff
runs the tests, and a failure comes back to it in the same turn. Two reviewers read the change at
the same time, one for bugs and one for missing tests, and a fresh reviewer decides from both
findings. The nested `wrap-up` workflow runs the tests a last time and writes `summary.md`.

```sh
sous run ticket --ticket "$(cat tickets/TK-1.md)"
sous approve <run>                                # the plan is fine
sous approve <run> --exit revise --note "Test the empty text too."
sous wait <run>
```

### Emails

`emails.yaml` works in the project folder. A mail sorter writes `sorted.md`, a mail writer drafts
the replies in `drafts.md`, and the run waits for you. Approve, and the last step copies the drafts
to `drafts.md` in the project folder. Send them back with a note, and the writer drafts again.
Nothing sends an email.

```sh
sous run emails
sous artifacts <run> write.1 drafts.md            # read the drafts
sous approve <run>                                # keep them
sous approve <run> --exit redraft --note "Shorter, please."
```

### The factory

`factory.yaml` takes one ticket per run. A triager judges whether the ticket is clear. A clear
ticket goes to the `ticket` workflow, as a nested step. A vague one ends the run with "Too vague:"
and what a person must add. `TK-3` is too vague on purpose. A shell loop starts one run per ticket:

```sh
for f in tickets/*.md; do sous run factory --ticket "$(cat "$f")"; done
```

## The build

`build/` builds one stage of a project from its design. A first step checks that `STAGE_TEST` is
set. A build planner cuts the stage into tickets and saves `plan.md`. A lead then starts a
`build-ticket` helper for each ticket, each in a worktree of its own, and lands each with
`.sous/scripts/land.sh`. Then it starts a `verifier` helper for each gate. Its handoff commits the
proofs.

`build-ticket.yaml` is the helper's workflow: an implementer writes the tests first, a script step
runs the stage's tests and sends a failure back, a reviewer reads the change, and a last script
step commits it. Its output, the folder to land, is the helper's result.

The stage's test command comes from `STAGE_TEST` in the run's env file:

```sh
echo 'STAGE_TEST=pnpm test' > .env
sous run build --design docs/stage-2.md --env-file .env
sous status <run> --tree
```

## implement-ticket

`implement-ticket/` takes a Linear ticket to a pull request with a test writer, an implementer, a
fresh reviewer and a verifier. Its `.sous/triggers.yaml` starts a run when a ticket gets the label
`sous`. [Its README](implement-ticket/README.md) says how to run it in your project, by hand or
from the label.
