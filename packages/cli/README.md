# @sous-run/cli

The `sous` command. A sous run is a team of Claude Code and Codex agent sessions that hand work to
each other with the tool `handoff(to, message)`, in the background, on your own machine. Work
moves only on a handoff, and a turn that ends without one is told to continue. A handoff to `done`
ends the run with its message as the result.

You need git, Node.js 22 or newer, and Claude Code 2.1.330 or newer or Codex 0.169.x, logged in.

```sh
npm install --global @sous-run/cli
sous run "Fix the failing date test."   # one session in a new worktree
sous run ticket --ticket TK-1           # .sous/workflows/ticket.md, a team with routes
sous status                             # what needs you first, then what runs
sous serve                              # the page, at http://127.0.0.1:4318
```

`sous help` lists the commands. The
[repository's README](https://github.com/AlexMaggioni/sous#readme) says how a run, a workflow, the
person, helpers and the page work, and
[the design](https://github.com/AlexMaggioni/sous/blob/main/docs/features/teams/DESIGN.md) records
each choice.

## Files of a run

The home is `~/.sous`, or the folder `SOUS_HOME` names. A run's files are in `<home>/runs/<run>`:
`run.json` (the record), `messages.jsonl` (the thread), `members.json` (each member's session and
turns), `transcripts/<member>.jsonl`, `worker.log`, and `lock` while a process writes. Its
worktree is `<home>/worktrees/<run>`, on the branch `sous/<run>`.

## Tests

`pnpm --filter @sous-run/cli test` runs the stories of the design and the other tests on the fake
programs in `test/fakes`, with no credentials. The same stories run on the real `claude`, on Haiku
at low effort, with `SOUS_LIVE=1`. The header of `test/live/stories.test.ts` shows how.

## Inside

The package depends only on `@sous-run/harnesses`, yaml and smol-toml. `page/` holds the page's
stylesheet and script, and `skill/sous/` the skill an agent reads to drive sous.

| File | What it holds |
| --- | --- |
| `src/cli.ts` | the entry, which `bin` names as `dist/cli.js` |
| `src/main.ts` | the commands, their flags and `sous help` |
| `src/runs.ts` | starting a run, its worker, and stopping the worker |
| `src/worker.ts` | the worker, `sous _worker <run>`, which runs the loop and writes how the run ended |
| `src/loop.ts` | who works next, each member's turns, and the rules of the handoff tool |
| `src/endpoint.ts` | the MCP server that gives each member the tools `handoff` and `start` |
| `src/helpers.ts` | the helper runs a member starts with `start(name, prompt)` |
| `src/words.ts` | every text sous sends to an agent |
| `src/workflow.ts` | the team of a run, from a prompt, a chain of names or a workflow file |
| `src/agents.ts` | finding and reading a member's agent file |
| `src/store.ts` | the run files, read and written under the run's lock |
| `src/home.ts` | the home folder and its `config.json` |
| `src/place.ts` | where the members work: a new worktree or the project folder, and the notes file |
| `src/env.ts` | the variables of `--env-file` and `.sous/secrets.env` |
| `src/command.ts` | a route's command, and the program `sous join` opens |
| `src/show.ts` | what `sous status` and `sous log` print |
| `src/serve.ts` | `sous serve`, the page's server |
| `src/page.ts` | the HTML of the runs page, a run's page and a member's transcript |
| `src/api.ts` | the JSON the new page reads: the runs and their projects, and one run with its team and thread |
| `src/catalog.ts` | the JSON of the new page's workflows, agents, skills and MCP servers, from each known project and the user's folders |
| `src/redact.ts` | hiding the credentials in the text the catalog sends |
| `src/avatar.ts` | an agent's avatar, a shape and a color picked from its name |
| `src/graph.ts` | the team as an SVG graph |
| `src/markdown.ts` | the Markdown the page shows, escaped |
