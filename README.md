<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-dark.svg">
    <img src="docs/brand/lockup-light.svg" alt="sous" width="300">
  </picture>
</p>

<p align="center">
  Orchestrate teams of Claude Code and Codex agents, on your own machine.
</p>

<p align="center">
  <a href="https://github.com/AlexMaggioni/sous/actions/workflows/ci.yml"><img src="https://github.com/AlexMaggioni/sous/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://www.npmjs.com/package/@sous-run/cli"><img src="https://img.shields.io/npm/v/%40sous-run%2Fcli?color=B5602A" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-B5602A" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-22%2B-7A3A16" alt="Node 22 or newer">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/run-dark.png">
    <img src="docs/assets/run-light.png" alt="A run's page: the team as a graph, the thread of messages beside it, and a reviewer's question that waits for an answer" width="920">
  </picture>
  <br>
  <sub>A run on the page that <code>sous serve</code> opens, with sample runs.</sub>
</p>

sous orchestrates teams of coding agents. You choose the members, say who may hand work to whom,
and set what must hold before work moves on. The agents handle the rest. They message each other,
pass work back and forth, and come to you when they need a decision. Each member is a real Claude
Code or Codex session, so a team can do everything your own sessions can.

sous is an agent-native CLI. It comes with a skill, so the agent you already work with starts
the teams, follows them and brings you their questions.

## Why sous

If you use Claude Code or Codex for real work, you have been the relay. You ask one session for a
change, paste its summary into another, carry the answer back, run the tests, and start again.
sous does the relaying.

- **Agents that work together.** Each member is a full session with its own context, agent file
  and model. Members message each other, send work back, share notes, and start helpers for side
  tasks.
- **You set the rules, the agents choose the steps.** Say who may hand work to whom, and add a
  rule only where you need one. There is no script of steps to write.
- **Checks no agent can skip.** Put a command on a route, such as your tests. The work moves only
  when the command passes, so "the tests pass" is a fact and not a claim.
- **Claude Code and Codex on one team.** The agent files you already have are the members. They
  run on the logins you have, with no service to host and no key to add.
- **It goes on without you.** Teams work in the background, several at once, each in its own git
  worktree. A member that needs a decision asks you, and you can step into any session.
- **Your agent runs it.** You ask in plain words. Your agent starts the team and reports back.

## Get started

You need git, Node.js 22 or newer, and Claude Code 2.1.330 or newer or Codex 0.169.x, logged in.

Install sous, and give its skill to your agent:

```sh
npm install --global @sous-run/cli

# Claude Code
mkdir -p ~/.claude/skills
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.claude/skills/sous

# Codex
mkdir -p ~/.agents/skills
ln -s "$(npm root --global)/@sous-run/cli/skill/sous" ~/.agents/skills/sous
```

Then ask your agent, in a project:

```text
Use sous to find why the date test fails, and fix it.
Use sous with my implementer and reviewer agents to add a CSV export.
Run the ticket workflow on TK-142 with sous, and tell me when it needs me.
Write a sous workflow for our release notes, with a writer and my approval at the end.
```

Your agent starts the run and tells you its id. It waits in the background, shows you each
question in full, and passes your answer on. It never answers or approves for you. When the run
ends, it reads the result and the diff, and reports what it checked.

Members work unattended, so they never stop at a permission prompt, and a worktree is not a
sandbox. [What members may do](docs/reference.md#what-members-may-do) has the rules. If you use
sous 0.1.0, do the [upgrade steps](CHANGELOG.md#upgrading-from-010) with 0.1.0 first.

## Teams you can build

sous has no built-in team. You describe one, with as few rules as the task needs: a prompt for
one session, a list of agents, or a workflow file. These three come from the
[examples](examples/README.md).

**A ticket team.** The implementer reaches the reviewer only when the tests pass. The reviewer
starts a new session for each review, and the verifier commits on the way to done.

```mermaid
flowchart LR
  implementer -- "tests pass" --> reviewer
  reviewer --> implementer
  reviewer --> verifier
  verifier --> implementer
  verifier -- "commit" --> done([done])
```

**A draft that waits for you.** A sorter reads the inbox, and a writer drafts the replies. Nothing
is saved until you approve, and a note from you sends the drafts back.

```mermaid
flowchart LR
  sorter[mail-sorter] --> writer[mail-writer]
  writer -- "asks your approval" --> you([you])
  you -- "approve, or send back" --> writer
  writer -- "save the drafts" --> done([done])
```

**A lead that starts its own teams.** A planner cuts a design into tickets. The lead starts one
ticket team per ticket, each in a worktree of its own, and lands their work.

```mermaid
flowchart LR
  planner[build-planner] --> lead
  lead -. starts .-> t1[ticket team]
  lead -. starts .-> t2[ticket team]
  lead -. starts .-> t3[ticket team]
  lead --> done([done])
```

A workflow is one Markdown file. Its frontmatter names the members and their routes, and its body
is the brief every member gets. A ticket team fits in this file:

```md
---
inputs:
  ticket: { type: string, required: true }
start: implementer
team:
  implementer:
    to:
      reviewer: { run: scripts/tests.sh }
  reviewer:
    fresh: true
    to: [implementer, verifier]
  verifier:
    to:
      implementer: {}
      done: { run: scripts/commit.sh }
---
Implement this ticket: {{ticket}}
```

## See every run, and answer from one place

`sous serve` opens a page on your machine. Home lists each question and each approval, across
your projects. Answer in the box, approve, or send the work back with a note.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
    <img src="docs/assets/home-light.png" alt="Home: a reviewer's question with an answer box, and a writer's draft with Approve and Send back" width="920">
  </picture>
</p>

A run's page draws the team as a graph, with the thread beside it. Click a member to see what it
does now, its agent and its model. Join opens the member's own Claude Code or Codex session in
your terminal, and the run goes on when you leave.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/member-dark.png">
    <img src="docs/assets/member-light.png" alt="A run's page with the reviewer's card open: what it does now, its agent, its model, and the Message and Join buttons" width="920">
  </picture>
</p>

You also start runs from the page, and browse the workflows, agents, skills and MCP servers of
your projects. It works on a phone, in light and dark.

## Learn more

Everything your agent and the page do is a `sous` command you can type.

- [The reference](docs/reference.md) lists the commands, the options of a workflow file, and what
  members may do.
- [The examples](examples/README.md) are workflows to run and copy.
- [The design](docs/features/teams/DESIGN.md) says how a run works and records each choice made
  while building it.
- [The changelog](CHANGELOG.md) lists what each version changed.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to build sous from source, run its tests and make a
release. sous is developed on macOS, and CI runs the tests on Linux.

## License

Apache-2.0. See [LICENSE](LICENSE). sous started from code that others wrote under the same
license, and [NOTICE](NOTICE) names it.
