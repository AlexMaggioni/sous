# @sous-run/cli

The `sous` command. `sous` runs teams of Claude Code and Codex agents on your own machine. You pick
the members and say who can hand work to whom. Where it matters, you add a check that has to pass
before the work moves on, like your test suite. The agents handle the rest. They pass the work
along, send it back when it isn't done, and come to you when there's a decision only you can make.

Each member is a real Claude Code or Codex session, and a team works in the background, in a git
worktree on a branch of its own. You don't have to type these commands yourself. The package comes
with a skill, in `skill/sous`, so the agent you already work with can start a team, follow it and
bring you its questions. `sous skill install` copies it into the skills folder of Claude Code and
of Codex.

You'll need git, Node.js 22 or newer, and an agent you're logged in to: Claude Code 2.1.330 or
newer, or Codex 0.169.x.

```sh
npm install --global @sous-run/cli
sous run "Fix the failing date test."   # one session in a new worktree
sous run ticket --ticket TK-1           # a team, from .sous/workflows/ticket.md
sous status                             # what needs you first, then what runs
sous serve                              # the page, at http://127.0.0.1:4318
```

`sous help` lists the commands. The
[repository's README](https://github.com/AlexMaggioni/sous#readme) shows what a team and the page
can do, [the reference](https://github.com/AlexMaggioni/sous/blob/main/docs/reference.md) has the
options, and [the design](https://github.com/AlexMaggioni/sous/blob/main/docs/features/teams/DESIGN.md)
records each choice.

## Files of a run

The home is `~/.sous`, or the folder `SOUS_HOME` names. A run's files are in `<home>/runs/<run>`:
`run.json` (the record), `messages.jsonl` (the thread), `members.json` (each member's session and
turns), `transcripts/<member>.jsonl`, `worker.log`, and `lock` while a process writes. Its
worktree is `<home>/worktrees/<run>`, on the branch `sous/<run>`.

## Tests

`pnpm --filter @sous-run/cli test` runs the stories of the design and the other tests on the fake
programs in `test/fakes`, with no credentials. The same stories run on the real `claude`, on Haiku
at low effort, with `SOUS_LIVE=1`. The header of `test/live/stories.test.ts` shows how.
`test/live/walkthroughs.test.ts` runs the three walk-throughs of dynamic workflows the same way,
on `claude` and `codex`.

## Inside

The package depends only on `@sous-run/harnesses`, yaml and smol-toml. `skill/sous/` holds the
skill an agent reads to drive `sous`. A packed `sous` also carries `view/`, the built page of
`packages/view`, which `scripts/pack.mjs` copies in before the pack.

| File | What it holds |
| --- | --- |
| `src/cli.ts` | the entry, which `bin` names as `dist/cli.js` |
| `src/main.ts` | the commands, their flags and `sous help` |
| `src/settings.ts` | each `set` of the tool `start` and each `--set` of `sous run` and `sous resume`, checked against the team and the programs' lists and written into it, and the reader of those lists |
| `src/errors.ts` | the two errors a command throws, a wrong call and a problem in what it names, and the sentence of a file that cannot be read |
| `src/limits.ts` | the check of a member's `sous:` line, before each command its process calls |
| `src/runs.ts` | starting a run, its worker, stopping the worker, and the resume of one run |
| `src/worker.ts` | the worker, `sous _worker <run>`, which runs the loop and writes how the run ended |
| `src/loop.ts` | who works next, each member's turns, and the rules of the handoff tool |
| `src/endpoint.ts` | the MCP server that gives each member the tools `handoff` and `start` |
| `src/helpers.ts` | the helper runs a member starts with the tool `start`, the checks of its inputs, its questions sent on to its starter, the message a stop of one helper sends its starter, and the notes on a helper's messages |
| `src/words.ts` | every text sous sends to an agent |
| `src/workflow.ts` | the team of a run, from a prompt, a chain of names or a workflow file |
| `src/cron.ts` | the cron line of a schedule, read and matched in local time |
| `src/schedules.ts` | `schedule-state.json`, `sous schedule on`, `off` and the list, and the hold of a schedule whose file changed |
| `src/recovery.ts` | `recovery.json`, and the round's resume of a run it saw running whose worker stopped, at most three times |
| `src/agents.ts` | finding and reading a member's agent file, and the program of each member of a team |
| `src/store.ts` | the run files, read and written under the run's lock, and the home's state files under their locks |
| `src/home.ts` | the home folder, its `config.json`, and the member that `SOUS_MEMBER` names |
| `src/place.ts` | where the members work: a new worktree or the project folder, the notes file, and for a Codex member's words whether its folder is in a linked worktree and the branch HEAD names |
| `src/env.ts` | the variables of `--env-file` and `.sous/secrets.env` |
| `src/command.ts` | a route's command, and the program `sous join` opens |
| `src/show.ts` | what `sous status` and `sous log` print, which questions need the person, and who gets a tell that names no member |
| `src/tree.ts` | the trees of `sous status`: every top run, each with its helpers, and `sous status --tree <run>` with each run's settings |
| `src/serve.ts` | `sous serve`, the page's server, with the timers of the round and of the beat that writes `serve.json` |
| `src/service.ts` | `sous service`: the launchd agent or systemd user unit that runs `sous serve` at each login |
| `src/skill.ts` | `sous skill`: the copy of `skill/sous` in the skills folder of Claude Code and of Codex |
| `src/api.ts` | the JSON the page reads: the runs and their projects, and one run with its team and thread |
| `src/catalog.ts` | the JSON of the page's workflows, agents, skills and MCP servers, from each known project and the user's folders, and `sous catalog`, which lists the harnesses ready here and the workflows and agents of one project and the home |
| `src/redact.ts` | hiding the credentials in the text the catalog sends |
| `src/avatar.ts` | an agent's avatar, a shape and a color picked from its name |
| `src/markdown.ts` | the Markdown marks taken out of a one-line summary |
