# implement-ticket

A sous workflow that takes a Linear ticket to a pull request. Its steps:

1. `write-tests`: a test writer writes the ticket's tests first and saves `criteria.md`, the
   numbered criteria with the tests that cover each. Its handoff runs
   `.sous/scripts/lock-tests.sh`, which commits the tests and locks those files.
2. `implement`: an implementer makes the tests pass and saves `change.md`. When a locked test
   looks wrong in a run that isn't hands-off, it asks you. When you agree, it sends the test writer
   back to change it.
3. `check`: `.sous/scripts/checks.sh` fails when a locked test changed or the test command fails,
   and its output goes back to the implementer.
4. `review`: a fresh reviewer each round sends blockers to the implementer, a case no test
   catches to the test writer, and the criteria that need the running result to the verifier, as
   the `qa` input says.
5. `verify`: a verifier proves those criteria on the running result.
6. `open-pr`: `.sous/scripts/open-pr.sh` gets the pull request as its message, the title on the
   first line and then the body. It runs the checks again, commits the work, pushes the branch and
   opens the pull request with `gh`.

## The files

- `.sous/workflows/implement-ticket.yaml`: the steps.
- `.sous/agents/`: `test-writer`, `implementer`, `reviewer` and `verifier`.
- `.sous/scripts/`: `lock-tests.sh`, `checks.sh` and `open-pr.sh`. The comment at the top of each
  says what it does.
- `.sous/triggers.yaml`: the trigger `ticket-labeled`, which starts a run when a ticket gets the
  label `sous`.

## Run it on a ticket

1. Copy the `.sous` folder into your project, and commit it. The run works in a new worktree,
   which holds only committed files.
2. sous finds an agent in `.sous/agents` first. To use your own agents of the same names, such as
   those in `.claude/agents`, remove the example's files.
3. Give Claude Code the Linear MCP server, in your user settings or the project's `.mcp.json`.
   Each agent reads the ticket through it.
4. Log in to `gh`, and make sure the project's remote is `origin`.
5. Give the worktree its dependencies. It has no ignored files, such as `node_modules` or `.env`.
   `setup` in `.sous/config.json` runs in each new worktree and can install them, and `copy`
   there copies ignored files into it. With neither, the test writer installs them.
6. Check out the branch the work starts from, then check the workflow and start it:

```sh
sous check implement-ticket
sous run implement-ticket --ticket IE-323 --env-file .env
```

`--env-file` gives each turn and each script the file's variables, such as keys the tests need.
Other inputs:

- `--test "<command>"` runs the whole test suite, `npm test` by default.
- `--qa auto|always|never`: `auto` proves on the running result only the criteria that need it, or
  every criterion when the ticket asks for QA.
- `--base <branch>` is the branch the pull request goes into. By default it is the repository's
  default branch.

`sous status` lists the run, and `sous log <run> -f` follows it. In a run that isn't hands-off, the
questions of the test writer and the implementer come to you. Answer with
`sous tell <run> "<answer>"`.

## Start it from a label

`.sous/triggers.yaml` polls your Linear team every minute. When a ticket gets the label `sous`, it
starts `implement-ticket` with the ticket's address as `ticket`. It comments on the ticket when
the run starts, when it waits for you and when it ends. A run the trigger starts is hands-off.
Nobody answers its agents' questions, so each agent decides by itself and writes what it assumed in
its notes.

1. Set `team` in the file to your team's key, such as `ENG`.
2. Put a Linear personal API key in `~/.sous/secrets.env`, as the line
   `LINEAR_API_KEY=lin_api_...`.
3. Push the `.sous` folder. A trigger's run starts from the latest commit of the remote's default
   branch.
4. In the project folder, run `sous trigger on ticket-labeled`.

The first poll starts nothing. It records the time of the team's latest change, so a label added
before you turned the trigger on starts no run. `sous trigger log` shows each change the trigger
saw and what it did. The connector's
[README](../../packages/connector-linear/README.md) has its settings, webhooks and limits.
