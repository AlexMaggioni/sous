# implement-ticket

A sous2 workflow that takes a Linear ticket to a pull request. It is a team of four agents:

- `test-writer` writes the ticket's tests first. Its handoff to the implementer runs
  `scripts/lock-tests.sh`, which commits the tests and locks those files.
- `implementer` makes the tests pass. Its handoff to the reviewer runs `scripts/checks.sh`, which
  refuses when a locked test changed or the test command fails.
- `reviewer`, a fresh session each round, sends blockers to the implementer and a case no test
  catches to the test writer.
- `verifier` proves on the running result the criteria the tests cannot prove, as the `qa` input
  says.

The handoff to `done` runs `scripts/open-pr.sh`. Its message is the pull request: the title on the
first line, then the body. The script runs the checks again, commits the work, pushes the branch
and opens the pull request with `gh`.

## The files

- `.sous/workflows/implement-ticket.md`: the team and the brief every member gets.
- `scripts/lock-tests.sh`, `scripts/checks.sh` and `scripts/open-pr.sh`: the route commands. The
  comment at the top of each says what it does.

## Run it on a ticket

1. Copy `.sous/workflows/implement-ticket.md` and the `scripts` folder into your project, and
   commit them. The run works in a new worktree, which holds only committed files.
2. Put agent files named `test-writer`, `implementer`, `reviewer` and `verifier` in the project's
   `.claude/agents`. sous2 looks there before `~/.claude/agents`, so these win over other agents of
   the same names. For agents kept as rulesync subagents, copy them to the project's
   `.rulesync/subagents` and run `npx rulesync generate --targets claudecode --features subagents`.
   The skills they name must be where Claude Code finds them, such as `~/.claude/skills`.
3. Give Claude Code the Linear MCP server, in your user settings or the project's `.mcp.json`. Each
   agent reads the ticket through it.
4. Log in to `gh`, and make sure the project's remote is `origin`.
5. Give the worktree its dependencies. It has no ignored files, such as `node_modules` or `.env`.
   An agent named `setup` in the project's `.claude/agents` runs first in each new worktree and
   can install them. `copy:` in `.sous/config.json` copies ignored files into it. With neither,
   the test writer installs them before it writes the tests.
6. Check out the branch the work starts from, then check the workflow and start it:

```sh
sous2 check implement-ticket --ticket IE-323
sous2 run implement-ticket --ticket IE-323 --env-file .env
```

`--env-file` gives each turn and each route command the file's variables, such as keys the tests
need. Other inputs:

- `--test "<command>"` runs the whole test suite, `npm test` by default.
- `--qa auto|always|never`: `auto` proves on the running result only the criteria that need it, or
  every criterion when the ticket asks for QA.
- `--base <branch>` is the branch the pull request goes into. By default it is the repository's
  default branch.

`sous2 status` lists the run, and `sous2 log <run> -f` follows its messages. The test writer's
questions and a request to change a locked test come to you. Answer with
`sous2 tell <run> <member> "<answer>"`. To change a locked test, tell the test writer, whose next
handoff locks the change.

## What it gives up from implement-ticket.js

The old workflow was code around the same agents. This one leaves these out:

- The test checker and the test judge. You judge a request to change a locked test.
- The runs of each test alone with its red or green label, and the check that a red test still
  fails on the starting code.
- The type checker and the linter, unless the `--test` command runs them.
- The `--pr false` and `--proofs` inputs, the draft pull request, and the body the code built. The
  member that hands to done writes the body.
- The run's start on the `--base` branch. Check that branch out before the run.
