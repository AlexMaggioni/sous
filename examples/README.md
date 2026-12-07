# Examples

Each example is a workflow file in a `.sous/workflows/` folder, with the scripts its routes run.
The frontmatter names the members and the routes between them, and the body is the brief that
every member gets. A route's command is a script in the example's `scripts/` folder, with a
comment at its top that says what it checks or does. It gets the message on stdin and each input
as `SOUS_INPUT_<NAME>`. A run in a worktree has only the committed files, so commit the scripts in
your project.

## textkit

`textkit/` is a small Node library with two known bugs, three tickets and an inbox. Its
`.sous/workflows/` folder holds four workflows, and `.rulesync/subagents/` the agents they use,
in rulesync's format. Each agent runs on Claude Code with haiku, to keep the runs cheap.

Set up a copy, since the ticket workflow needs a git repo to branch from. sous reads agents from
`.claude/agents`, not from `.rulesync`, so generate them in the copy:

```sh
examples/setup-textkit.sh ~/textkit
cd ~/textkit
npx rulesync generate --targets claudecode --features subagents
sous check ticket --ticket "$(cat tickets/TK-1.md)"
```

For a member with no agent file in the project, sous takes the file of the same name in your own
agents folder, `~/.claude/agents` or the one in `$CLAUDE_CONFIG_DIR`. So your own `implementer`
or `reviewer` runs in the textkit one's place when the project has none. Only a name with no file
in either place runs as a plain session.

### The ticket workflow

`ticket.md` is an implementer, a fresh reviewer and a verifier. On the route to the reviewer,
`scripts/tests.sh` runs the `--test` command, `npm test` by default, and a failure goes back to the
implementer in the same turn. On the route to done, `scripts/commit.sh` runs the tests again and
commits the change on the run's branch.

```sh
sous run ticket --ticket "$(cat tickets/TK-1.md)" --wait
```

### Emails

`emails.md` is a mail sorter and a mail writer, in the project folder. The writer hands the drafts
to you for approval. Once you approve, it hands them to done, and `scripts/save-drafts.sh` writes
`drafts.md` in the project folder. Nothing is sent.

```sh
sous run emails
sous approve <run>                  # keep the drafts
sous tell <run> "Shorter, please"   # the writer redrafts them with this note
```

### The factory

`factory.md` takes one ticket per run. A triager hands a clear ticket to the same team as
`ticket.md`, or ends the run with "Too vague:" and what a person must add. `TK-3` is too vague on
purpose. A shell loop starts one run per ticket:

```sh
for f in tickets/*.md; do sous run factory --ticket "$(cat "$f")"; done
```

### The scout

`scout.md` runs at the top of each hour, hands-off. It finds each ticket whose line says
`Status: Todo`, claims it by changing the line to `Status: In progress`, and starts a ticket run
with the ticket's text. Its `sous: [run, status]` line lets it call only those two commands,
besides `sous help` and `sous version`, which always work. TK-1 and TK-2 are Todo. TK-3 says
`Status: Backlog`, so the scout leaves it.

Try it once, or turn its schedule on. Either way, the scout and the ticket runs it starts run live,
on haiku:

```sh
sous run scout --wait      # claims TK-1 and TK-2, and starts a ticket run for each
sous schedule on scout     # or: fire it each hour, while sous serve runs
sous serve
```

A scout that finds no Todo ticket starts nothing. Set a ticket's line back to `Status: Todo` to
try again.

To try it on the fake Claude Code, with no login and no tokens, run its test from a checkout of
sous. The test turns the scout on, fires it on a fake clock, and checks the two ticket runs:

```sh
pnpm install && pnpm build
cd packages/cli
node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/scout.test.ts
```

Story 20 in `packages/cli/test/live/stories.test.ts` runs the same scout live, on haiku at low
effort, with `SOUS_LIVE=1`. The header of that file shows how.

## The build

`build/.sous/workflows/build.md` builds one stage of a project from its design. A build planner
cuts the stage into tickets, and a lead starts a `build-ticket` helper run for each ticket, each
in a worktree of its own, and lands each with `scripts/land.sh`. Then it starts a verifier helper
for each gate. The lead's instructions are the agent file `build/.claude/agents/build-lead.md`.

To use it, copy into your project `build.md`, `build-ticket.md`, the `scripts` folder and
`build-lead.md`, and commit them. The stage's test command comes from `STAGE_TEST` in the run's
env file:

```sh
echo 'STAGE_TEST=pnpm test' > .env
sous run build --design docs/stage-2.md --env-file .env
```

## Scouts

`scouts/.sous/workflows/` holds two more scouts. Each starts a run for each new ticket in a
tracker, each hour, hands-off, and claims the ticket first so the next scout leaves it.

- `linear-scout.md` reads the Todo issues of a Linear team through the Linear MCP server, moves
  each to In Progress, then runs `sous run <workflow> --ticket <key>`. Its inputs are
  `linear_team`, a team key such as `ENG`, and `workflow`, `factory` by default. The input isn't
  named `team`, since `--team` is a flag of `sous run`. Your Claude Code needs the Linear MCP
  server.
- `github-scout.md` lists the open issues of the repository with the label `sous`, through `gh`.
  It adds the label `sous-claimed` to each and skips those that have it, then runs
  `sous run <workflow> --ticket` with the issue's title and body. Its inputs are `label`, `sous` by
  default, and `workflow`, `ticket` by default. It needs `gh`, logged in.

These two change real tickets and issues. Copy one into your project's `.sous/workflows/`, with
the workflow it starts, and set its inputs in its `on:` block. Try it once by hand before you turn
it on:

```sh
sous run linear-scout --linear_team ENG --wait
sous schedule on linear-scout
```

Neither has an agent file, so the scout runs as a plain session, or as your own `scout` agent.
Under `sous service`, the scout finds `gh` through the PATH that `sous service install` saved.

## implement-ticket

`implement-ticket/` takes a Linear ticket to a pull request with a test writer, an implementer, a
fresh reviewer and a verifier. [Its README](implement-ticket/README.md) says how to run it in your
project.

`sous status` lists the runs, and `sous log <run> -f` follows one. The table "The five workflows on
paper" in [the design](../docs/features/teams/DESIGN.md) lists what each workflow gave up from the
JavaScript workflow it replaced, and its section "Decided while writing the workflow files" the
choices taken while writing them.
