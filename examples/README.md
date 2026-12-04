# Examples

Each example is a workflow file in a `.sous/workflows/` folder, with the scripts its routes run.
The frontmatter names the members and the routes between them, and the body is the brief that
every member gets. A route's command is a script in the example's `scripts/` folder, with a
comment at its top that says what it checks or does. It gets the message on stdin and each input
as `SOUS_INPUT_<NAME>`. A run in a worktree has only the committed files, so commit the scripts in
your project.

## textkit

`textkit/` is a small Node library with two known bugs, three tickets and an inbox. Its
`.sous/workflows/` folder holds three workflows, and `.rulesync/subagents/` the agents they use,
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

## implement-ticket

`implement-ticket/` takes a Linear ticket to a pull request with a test writer, an implementer, a
fresh reviewer and a verifier. [Its README](implement-ticket/README.md) says how to run it in your
project.

`sous status` lists the runs, and `sous log <run> -f` follows one. The table "The five workflows on
paper" in [the design](../docs/features/teams/DESIGN.md) lists what each workflow gave up from the
JavaScript workflow it replaced, and its section "Decided while writing the workflow files" the
choices taken while writing them.
