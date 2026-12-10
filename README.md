<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/lockup-dark.svg">
    <img src="docs/brand/lockup-light.svg" alt="sous" width="300">
  </picture>
</p>

<p align="center">
  Orchestrate teams of Claude Code and Codex agents on your own machine.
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
  <sub>A run on the page that <code>sous serve</code> opens, with sample data.</sub>
</p>

With `sous`, you pick the members of a team and say who can hand work to whom. Where it matters,
you add a check that has to pass before the work moves on, like your test suite. The agents handle
the rest. They pass the work along, send it back when it isn't done, and come to you when they
need a decision.

Each member is a real Claude Code or Codex session, with your agent files and your login, so a team
can do anything your own sessions can. You don't have to learn the commands, either. `sous` is an
agent-native CLI that comes with a skill, so you can ask the agent you already use for a team in
plain words. That agent starts the run and brings you every question the team asks.

## Why `sous`

If you use Claude Code or Codex for real work, you've probably been the go-between. You ask one
session for a change, paste what it says into another, carry the answer back, run the tests, and
go around again. `sous` does that carrying for you.

- **Members talk to each other.** They hand off work with a message and share a notes file. Any
  member can start a helper for a side task, even a whole team from a workflow file it just wrote.
  It picks the program, model and effort each helper runs on, and whether it gets a worktree, and
  the helper's answer comes back to it as a message, with a count of its helpers that still work.
  A helper's questions go to the member that started it, which passes on to you what it can't
  answer. Only an approval comes straight to you. If you stop one helper, the member that started
  it gets a message and stops waiting for it. `sous status --tree <run>` shows the whole tree, one
  line per run, with what each one runs on. The skill that comes with `sous` tells the member
  which shape fits the task, where each helper works, and how to wait for them.
- **No steps to write.** Inside the handoffs you allow, the agents choose the order, and work goes
  back and forth as often as it needs to.
- **Checks the agents can't skip.** Put a check on a handoff, such as your tests. The handoff goes
  through only if it passes, and when it fails, the member gets the output back and has to fix the
  cause. So when a team tells you the tests pass, `sous` ran them.
- **Claude Code and Codex on one team.** A Codex agent can check what a Claude Code agent wrote.
  A member without an agent file runs on either one, with `harness: codex` in the workflow or
  `--set harness=codex` on the command line. Both use your own logins. There's no service to host
  and no API key to add. `sous catalog` shows which of the two is ready on your machine, with the
  models it lists, and the workflows and agents a run here can use.
- **It runs in the background.** Several teams can work at once, each in a git worktree of its own.
  You can join any member's session in your terminal and talk to it, and the run carries on when
  you leave. Turn on a workflow's cron line and it'll start on its own while `sous serve` runs,
  like a scout that picks up new tickets every hour and starts a team on each.

## Get started

You'll need git, Node.js 22 or newer, and an agent you're logged in to: Claude Code 2.1.330 or
newer, or Codex 0.169.x.

Install `sous`, then give its skill to Claude Code and Codex:

```sh
npm install --global @sous-run/cli
sous skill install
```

Now open your agent in a project and ask. For example:

```text
Use sous to find why the date test fails, and fix it.
Use sous with my implementer and reviewer agents to add a CSV export.
Run the ticket workflow on TK-142 with sous, and tell me when it needs me.
Write a sous workflow for our release notes, with a writer and my approval at the end.
```

Your agent starts the run, gives you its id, and waits in the background while the team works. If
a member asks you something, you see the question word for word, and your answer goes back to that
member. Your agent answers or approves in your place only if you told it to. Once the run ends, it
reads the result and the diff and tells you what it checked.

Members run unattended, and `sous` allows their tool requests unless an agent file refuses the
tool. A worktree isn't a sandbox either, so read
[what members may do](docs/reference.md#what-members-may-do) before your first run. Upgrading from
0.1.0? Do the [upgrade steps](CHANGELOG.md#upgrading-from-010) while you're still on 0.1.0.

## Teams you can build

You describe the team each task needs: a prompt for one session, a list of agents, or a workflow
file with routes and checks. Here are three from the [examples](examples/README.md).

**A ticket team.** The implementer can reach the reviewer only once the tests pass. Each review
starts in a fresh session, and the verifier commits on the way out.

```mermaid
flowchart LR
  implementer -- "tests pass" --> reviewer
  reviewer --> implementer
  reviewer --> verifier
  verifier --> implementer
  verifier -- "commit" --> done([done])
```

**Mail replies you approve.** A sorter goes through the inbox and a writer drafts the replies, then
stops for your approval. Approve, and a script saves the drafts to a file. Send them back with a
note, and the writer tries again.

```mermaid
flowchart LR
  sorter[mail-sorter] --> writer[mail-writer]
  writer -- "asks your approval" --> you([you])
  you -- "approve, or send back" --> writer
  writer -- "save the drafts" --> done([done])
```

**A lead that starts its own teams.** A planner splits a design into tickets. The lead then starts
a ticket team for each one, every team in a worktree of its own, and lands their work as they
finish.

```mermaid
flowchart LR
  planner[build-planner] --> lead
  lead -. starts .-> t1[ticket team]
  lead -. starts .-> t2[ticket team]
  lead -. starts .-> t3[ticket team]
  lead --> done([done])
```

Each of these is a single Markdown file. The frontmatter lists the members and their routes, and
the body is the brief every member reads. Here's the whole ticket team:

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

## Follow every run on one page

Run `sous serve` and a page opens on your machine. Its home page lists every question and approval
waiting for you in any of your projects, and you can answer, approve, or send work back with a note
from there.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
    <img src="docs/assets/home-light.png" alt="Home: a reviewer's question with an answer box, and a writer's draft with Approve and Send back" width="920">
  </picture>
</p>

Open a run to see the team as a graph, with the conversation beside it. Click a member to see what
it's working on, and press Join to open its own Claude Code or Codex session in your terminal. A
helper's card says why its starter started it, what it runs on, and the folder it works in.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/member-dark.png">
    <img src="docs/assets/member-light.png" alt="A run's page with the reviewer's card open: what it does now, its agent, its model, and the Message and Join buttons" width="920">
  </picture>
</p>

You can also start runs from the page and browse the workflows, agents, skills, and MCP servers in
your projects.

## Learn more

Anything your agent or the page does, you can also do yourself with a `sous` command.

- [The reference](docs/reference.md) covers the commands, the options of a workflow file, and
  what members may do.
- [The examples](examples/README.md) are ready to run or copy.
- [The design](docs/features/teams/DESIGN.md) explains how a run works and why it's built that
  way.
- [The changelog](CHANGELOG.md) lists what changed in each version.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers building `sous` from source, running its tests, and
making a release. Day-to-day work happens on macOS, and CI runs the tests on Linux.

## License

Apache-2.0. See [LICENSE](LICENSE). Parts of `sous` come from other Apache-2.0 projects, and
[NOTICE](NOTICE) lists them.
