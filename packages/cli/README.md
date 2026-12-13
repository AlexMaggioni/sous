# @sous-run/cli

The `sous` command. `sous` runs workflows of Claude Code and Codex agents on your own machine. A
workflow is a YAML file of steps: an agent session, a script, your approval, another workflow, or a
few steps at once. Each step lists where the work can go next, and the agent picks the exit that
fits. Where it matters, a script such as your test suite has to pass before the work moves on, and
an approval waits for you.

Each agent step is a real Claude Code or Codex session, and a run works in the background, in a git
worktree on a branch of its own. You don't have to type these commands yourself. The package comes
with a skill, in `skill/sous`, so the agent you already work with can start a run, follow it and
bring you its questions. `sous skill install` copies it into the skills folder of Claude Code and
of Codex.

You'll need git, Node.js 22 or newer, and an agent you're logged in to: Claude Code 2.1.330 or
newer, or Codex 0.169.x.

```sh
npm install --global @sous-run/cli
sous init                               # a ticket workflow, its agents and a test script
sous run ticket --ticket "Fix the date" # a run of .sous/workflows/ticket.yaml
sous run "Fix the failing date test."   # one session in a new worktree
sous status                             # what needs you first, then what runs
sous serve                              # the page, at http://127.0.0.1:4318
```

`sous help` lists the commands. The
[repository's README](https://github.com/AlexMaggioni/sous#readme) shows what a workflow and the
page can do, [the reference](https://github.com/AlexMaggioni/sous/blob/main/docs/reference.md) has
the details, and
[the design](https://github.com/AlexMaggioni/sous/blob/main/docs/features/steps/DESIGN.md) records
each choice.

## Files of a run

The home is `~/.sous`, or the folder `SOUS_HOME` names. A run's files are in `<home>/runs/<run>`:
`run.json` (the record and the plan), `state.json` (where each step is), `events.jsonl` (what
happened), `worker.log`, `lock` while a process writes, and `steps/<step>/<n>/` for each entry of
a step, with the message it got, its transcript, its scripts' output, its handoff message and its
artifacts in `out/`. Its worktree is `<home>/worktrees/<run>`, on the branch `sous/<run>`.

## Tests

`pnpm --filter @sous-run/cli test` runs the commands, `sous mcp` and the page's browser stories
against a real server on the fake programs in `test/fakes`, with no credentials. The last test of
`test/pack.test.ts` packs `sous` and installs it from the npm registry, with `SOUS_PACK=1`. Its
header shows how.

## Inside

The package depends on `@sous-run/engine`, which holds the server, the runs and the workflow
reader, on `@sous-run/sdk`, whose client every command calls, and on `@sous-run/triggers`, whose
part `sous serve` gives the server. `skill/sous/` holds the skill an
agent reads to drive `sous`. A packed `sous` also carries `view/`, the built page of
`packages/view`, which `scripts/pack.mjs` copies in before the pack.

| File | What it holds |
| --- | --- |
| `src/cli.ts` | the entry, which `bin` names as `dist/cli.js`, and the exit code of each failure |
| `src/main.ts` | the commands by name, and `sous help` |
| `src/args.ts` | the words of a call: its options, its positionals and a workflow's inputs |
| `src/runs.ts` | `sous run`, `wait`, `status`, `log` and `artifacts` |
| `src/control.ts` | `sous tell`, `approve`, `stop`, `resume` and `discard` |
| `src/files.ts` | `sous check`, `catalog`, `init` and `doctor` |
| `src/join.ts` | `sous join`, which opens a step's session in this terminal |
| `src/serve.ts` | `sous serve`, which runs the engine's server in this process with the page |
| `src/mcp.ts` | `sous mcp`, the MCP server over stdio for an outside agent |
| `src/triggers.ts` | `sous trigger list`, `on`, `off`, `test`, `fire` and `log`, and `sous connector check`, through the triggers part's calls |
| `src/skill.ts` | `sous skill`: the copy of `skill/sous` in the skills folder of Claude Code and of Codex |
| `src/show.ts` | what the commands print of the API's answers |
| `src/home.ts` | what `sous` reads of the environment: its home, its command and version, and the calling agent |
