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
    <img src="docs/assets/run-light.png" alt="A run's page while two reviewers check the change at the same time, with the ticket workflow's steps as a graph and the run's events beside it" width="920">
  </picture>
  <br>
  <sub>A real run of the ticket workflow, on the page that <code>sous serve</code> opens.</sub>
</p>

With `sous`, you write down how a piece of work should go, as steps in a YAML file. A step can be
an agent session, a script, your approval, another workflow, or a few steps at once. Each step
lists where the work can go next, and the agent picks the exit that fits when it hands off. Where
it matters, you put a check in the way, like your test suite, and the work doesn't move on until
it passes.

Each agent step is a real Claude Code or Codex session, with your login and your own settings, so
a step can do anything your own sessions can. You don't have to learn the commands, either. `sous`
comes with a skill, so you can ask the agent you already use to start a run in plain words. It
starts the run, waits in the background, and brings you every question a step asks.

## Why `sous`

If you use Claude Code or Codex for real work, you've probably been the go-between. You ask one
session for a plan, paste it into another, carry the answer back, run the tests, and go around
again. `sous` does that carrying for you, and it does it the same way every time.

- **The steps are yours, the choices are the agent's.** You say which steps exist and where each
  one can lead. Inside that, the agent decides: a reviewer sends the work back to the implementer
  or on to the next step, and a loop goes around as often as it needs to, up to the cap you set.
- **Checks the agents can't skip.** Put a script on a step's handoff, such as your tests. The
  handoff goes through only when the script passes. When it fails, the agent reads the output and
  keeps working in the same turn. So when a run tells you the tests pass, `sous` ran them.
- **Files that carry the work.** A step can be asked to save a plan, a list of findings or a JSON
  verdict, and a later step gets those files as its inputs. `sous` checks that each file is there,
  and that a JSON file matches its schema, before the step can hand off.
- **You decide where it counts.** An approval step stops the run and waits for you, with the files
  you should read. Approve it, or send the work back with a note. An agent's question reaches you
  word for word, and your answer goes back into the same session.
- **Helpers on demand.** An agent can start a helper for a side task, a single session or a whole
  workflow, and pick the agent, model and folder it runs in. The helper's answer comes back as a
  message, and its questions go to the agent that started it, unless you answer them first.
- **Claude Code and Codex in one run.** A Codex reviewer can check what a Claude Code implementer
  wrote. Both run on your own logins, so there's no service to host and no API key to add.
- **It runs in the background.** Several runs can work at once, each in a git worktree of its own.
  You can join any step's session in your terminal and talk to it, and the run carries on when you
  leave. Each run has a process of its own, and if one dies, say when your machine restarts, the
  server resumes that run once it's back.
- **Runs that start on their own.** A trigger in `.sous/triggers.yaml` starts a workflow on a
  clock, a webhook, or a change to a ticket in GitHub, GitLab, Jira, Linear or ClickUp. Say yours
  watches your Linear team for the label `sous`. Add it to a ticket and a run starts on that
  ticket, and `sous` comments there when the run starts, when it waits for you and when it ends.
  You turn a trigger on with `sous trigger on`, on one machine, so two laptops with the same
  repository don't both take the ticket.

## Get started

You'll need git, Node.js 22 or newer, and an agent you're logged in to: Claude Code 2.1.330 or
newer, or Codex 0.169.x.

Install `sous`, then give its skill to Claude Code and Codex:

```sh
npm install --global @sous-run/cli
sous skill install
sous doctor
```

`sous doctor` tells you whether git, Node.js, both agents, the server and the skill are ready, and
what to do about anything that isn't.

Now open your agent in a project and ask. For example:

```text
Use sous to find why the date test fails, and fix it.
Run the ticket workflow on TK-142 with sous, and tell me when it needs me.
Write a sous workflow for our release notes, with a writer and my approval at the end.
```

Your agent starts the run, gives you its id, and waits while the steps work. It answers or
approves in your place only if you told it to. Once the run ends, it reads the result and the
files the steps saved, and tells you what happened.

Would you rather type it yourself? `sous init` writes a working `ticket` workflow into your
project, with its agents and a test script:

```sh
sous init
sous run ticket --ticket "The count is wrong for an empty list." --wait
```

A step's agent works unattended with no permission prompt, and a worktree isn't a sandbox, so read
[what a step can do](docs/reference.md#what-a-step-can-do) before your first run. Coming from
0.2.0? The [upgrade steps](CHANGELOG.md#upgrading-from-020) are short.

## Workflows you can build

Here are three from the [examples](examples/README.md).

**A ticket, from plan to wrap-up.** It's the workflow `sous init` writes. A planner writes the
plan, and you approve it or send it back. The implementer can't hand off until the tests pass. Two
reviewers then read the change at once, one for bugs and one for missing tests, and a fresh session
decides whether it ships.

```mermaid
flowchart LR
  plan --> approve-plan([you approve])
  approve-plan -- revise --> plan
  approve-plan -- approve --> implement
  implement -- "tests.sh passes" --> review
  subgraph review [review, in parallel]
    correctness
    tests
  end
  review --> decide
  decide -- "a blocker" --> implement
  decide --> wrap-up
  wrap-up --> done([done])
```

Here's how the start of it reads:

```yaml
inputs:
  ticket: { type: string, required: true }
context: |
  You work on the repository in your folder. This run delivers one ticket:

  {{ticket}}
steps:
  - id: plan
    agent: planner
    prompt: Read the code the ticket touches and write the plan.
    outputs:
      plan.md: The plan, as numbered steps, each with the files it changes and how to test it.

  - id: approve-plan
    approval: Read the plan. Approve it, or send it back with a note.
    inputs: [plan/plan.md]
    to:
      - step: implement
        name: approve
      - step: plan
        name: revise
        when: The plan needs changes. The note says which.

  - id: implement
    agent: implementer
    prompt: Implement the plan with its tests, then commit your work on this branch.
    inputs: [plan/plan.md]
    handoff:
      - .sous/scripts/tests.sh
    max_entries: 3
```

Each agent is a Markdown file in `.sous/agents`, and the same file runs on Claude Code and on
Codex. Its frontmatter picks the model, the effort, the skills, the MCP servers and the tools, and
its body is the role:

```md
---
description: Writes the change and its tests.
effort: high
avatar: { shape: hex, color: teal }
---
You implement one plan at a time, tests first. Run the tests before you hand off, and say in your
message what you ran.
```

Your existing Claude Code and Codex agent files work by name too.

**Mail replies you approve.** A sorter goes through the inbox and a writer drafts the replies, then
the run waits for your approval. Approve, and a script saves the drafts to a file. Send them back
with a note, and the writer tries again.

```mermaid
flowchart LR
  sort --> write
  write --> approve-drafts([you approve])
  approve-drafts -- redraft --> write
  approve-drafts -- approve --> save
  save --> done([done])
```

**A lead that starts its own runs.** A planner splits a design into tickets. The lead then starts
a ticket workflow as a helper for each one, every helper in a worktree of its own, and lands their
work as they finish.

```mermaid
flowchart LR
  check-env --> plan
  plan --> lead
  lead -. starts .-> t1[build-ticket]
  lead -. starts .-> t2[build-ticket]
  lead -. starts .-> t3[build-ticket]
  lead --> done([done])
```

Run `sous check <workflow>` after each change to a file. It names each problem and each warning,
and a workflow with a problem won't start.

## Follow every run on one page

Run `sous serve` and a page opens on your machine. Its home page lists every question and approval
waiting for you in any of your projects, and you can answer, approve, or send work back with a note
from there.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
    <img src="docs/assets/home-light.png" alt="The home page with a run's plan waiting for approval, a link to the plan file, a box for a note, and the approve and revise buttons" width="920">
  </picture>
</p>

Open a run to see its steps as a graph, with every event beside it. Click a step to read each of
its visits: the message it got, the message it handed off, its scripts' output and its files. From
there you can read the session's whole transcript, or press Join to open it in your terminal.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/step-dark.png">
    <img src="docs/assets/step-light.png" alt="A finished run's page with the implement step's panel open. It shows the step's agent and model, the approval note it got, its handoff message, the exit code of its test script and the Join button" width="920">
  </picture>
</p>

You can also start runs from the page and browse the workflows, agents, skills, and MCP servers in
your projects.

## Drive it from anywhere

Everything goes through one local server, which the first command that needs it starts in the
background. The page, the `sous` command, your agent and your own code all call the same API.

- An agent without the skill can use the MCP server: `claude mcp add sous -- sous mcp`.
- Your own scripts can use the SDK, `@sous-run/sdk`:

```ts
import { connect } from "@sous-run/sdk/node";

const sous = await connect();
const { id } = await sous.runs.start({
  project: process.cwd(),
  workflow: "ticket",
  inputs: { ticket: "The count is wrong for an empty list." },
});
const run = await sous.runs.wait(id);
console.log(run.status, run.result);
```

## Learn more

- [The reference](docs/reference.md) covers every command, the workflow and agent files, the run
  folder, the API, the MCP tools and the SDK.
- [The examples](examples/README.md) are ready to run or copy.
- [The design](docs/features/steps/DESIGN.md) explains how a run works and why it's built that
  way.
- [The changelog](CHANGELOG.md) lists what changed in each version.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers building `sous` from source, running its tests, and
making a release. Day-to-day work happens on macOS, and CI runs the tests on Linux.

## License

Apache-2.0. See [LICENSE](LICENSE). Parts of `sous` come from other Apache-2.0 projects, and
[NOTICE](NOTICE) lists them.
