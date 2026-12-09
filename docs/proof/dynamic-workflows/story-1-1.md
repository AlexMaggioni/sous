# Story 1, gate 1: `sous catalog` lists what a lead can pick

Verdict: passed, at commit f05271a0 (the build of tickets 1 to 3), on 2026-12-08.

> 1. `sous catalog` and `sous catalog --json` list both harnesses as ready, with their models and
>    efforts, and the workflows and agents the scratch project and the home have. A lead runs
>    `sous catalog` from its own shell and names what it saw in its reply.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-1-1.sh
```

It runs the built `packages/cli/dist/cli.js` on the real Claude Code and Codex with the person's
own logins. `world.sh` makes a temporary scratch git project with one commit and a `SOUS_HOME` of
its own, so nothing reaches `~/.sous`, and removes both at the end. The script writes the project's
workflow `triage` (an input `issue`, required, and the members triager and fixer), the agents
`scout` (`.claude/agents`, haiku, low) and `linter` (`.codex/agents`, gpt-6-luna, low), and the home's
workflow `nightly`. It runs `sous catalog` and `sous catalog --json` from the project, then a lead
on Sonnet at low effort, and `check.mjs catalog` reads the outputs, the lead's transcript and its
Claude Code session file. Its log is [story-1-1/run.log](story-1-1/run.log), the outputs are
[catalog.txt](story-1-1/catalog.txt) and [catalog.json](story-1-1/catalog.json), and the run's
records are under [story-1-1/records](story-1-1/records). It took 23 seconds.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| Both harnesses are ready | `--json`: claude ready, Claude Code 2.1.339; codex ready, Codex 0.169.0. The text rows of both say `ready` | passed |
| Their models and efforts | `--json`: claude lists 15 models, among them haiku and sonnet, and the efforts low, medium, high, xhigh, max. codex lists gpt-6-luna and gpt-5.6-luna, and the efforts none, minimal, low, medium, high, xhigh. The text has an efforts line under each harness | passed |
| The project's workflows and agents | `--json` and text: `triage` (project, members triager and fixer, `issue` required), `scout` (claude, haiku, project), `linter` (codex, gpt-6-luna, project) | passed |
| The home's workflows | `--json` and text: `nightly`, scope home | passed |
| A lead runs `sous catalog` in its own shell | run 20261208-164646-4809: the lead's transcript has a Bash call of `sous catalog` whose output names both harnesses | passed |
| It names what it saw | the lead's reply names claude and codex, ready, triage, nightly, scout, linter, and a model of each harness from the catalog | passed |
| The lead ran on Sonnet | its Claude Code session file: 3 answers, each from claude-sonnet-5-5, and no advisor call | passed |

## Dynamic

The lead's run came from a prompt, and no workflow file in the project or the home named it. It
started no helper. The catalog it read is the one the script saved, and its reply names that
catalog's rows.

## Could the script fail

`check.mjs catalog` run on the records of gate 2's lead, which ran no `sous catalog`, failed: "the
lead's turn ran in its shell, and the output names the harnesses", and the reply names neither
ready, triage nor nightly.

## Notes

- The catalog's agent rows from the person's own home folders hold paths in the real home.
  `world.sh` cuts each one to "<a path in the real home, cut>" in the log and in the saved
  catalog. The rows of the scratch project keep their temporary paths.
- Models: the lead on Sonnet at low effort. No helper.
