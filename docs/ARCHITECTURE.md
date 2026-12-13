# Architecture

This file names the parts of sous, the one job of each, and how they talk. The owner agreed on the
split on 2026-12-12, while scoping step 2a. `test/architecture.test.mjs` holds the rules below
that code can break, and fails when a change breaks one.

## The picture

```
 People and programs                              Outside services
 CLI   page   sous mcp   SDK                      (GitHub, GitLab, ClickUp, Jira, Linear, clock)
   \     |      |       /                                   |
    \    |      |      /                          +---------+---------+
     HTTP API, /api/v1                            |    connectors     |  separate
          |                                       | poll, receive,    |  programs
          v                                       | report            |
 +-----------------------------+                  +---------+---------+
 | server                      |                            | JSON
 | routes, /hooks/, the timer  |<---------- API ------------+
 +------+----------------------+                  +---------+---------+
        |                                         |  triggers         |
        v                                         |  deliveries, work |
 +---------------+   every worker start           |  items, reports   |
 |  dispatcher   |   (engine/src/dispatch.ts)     +-------------------+
 |  queue, caps  |
 +------+--------+
        | begin
        v
 +---------------+    +-------------------+    +------------------+
 |    engine     |--->| harnesses         |--->| Claude Code,     |
 |    one run    |    |                   |    | Codex            |
 +------+--------+    +-------------------+    +------------------+
        |
        v
 Files: ~/.sous (runs, queue, triggers, secrets), project/.sous (workflows, agents, triggers.yaml)
```

## The parts

| Part | Package | Its one job | What it must not know |
|---|---|---|---|
| Engine | `packages/engine` | Run one workflow run: steps, exits, handoff scripts, approvals, sessions, artifacts, the worktree, stop and resume. | Where the work came from, any tracker or code host. Outside `dispatch.ts`, how many runs exist, the caps and the queue. |
| Server | `packages/engine` (`server.ts`, `api.ts`) | One API for every client. Host the webhook entry and the parts' timer. | Logic of its own. It routes calls to the engine and to the parts. |
| Dispatcher | `packages/dispatcher`, reached through `packages/engine/src/dispatch.ts` | Take every request to start a worker, queue it, apply the caps, and say when it may begin. `dispatch.ts` reads the caps, builds the groups, keeps the queue file and starts the worker. | What a run, a step or a delivery is. The package touches nothing on the machine. |
| Triggers | `packages/triggers` | Turn a delivery into a request for a run: filter, drop duplicates, keep work items and the delivery log. Send each run's status to its report target. | How a run executes. It uses the API only. |
| Connectors | `packages/connector-*`, written with `packages/connector` | Speak one outside service: fetch or receive its deliveries in the common shape, and write a status back. | sous's internals. A connector is a separate program. |
| Harnesses | `packages/harnesses` | Turn "run this step with this agent, prompt, skills and MCP servers" into a Claude Code or Codex session. | Workflows. An adapter sees one session at a time. |
| Clients | `packages/cli`, `packages/view`, `sous mcp`, `packages/sdk` | Let a person or a program start, watch, steer and answer runs. | State. A client reads everything from the API. |

`packages/sdk` holds the API's types, the `Part` type and the client, which every client and the
triggers part use.
`sous serve`, in the cli, puts the server and the triggers part together in one process.

## The interfaces

1. The HTTP API, under `/api/v1` on 127.0.0.1. It is the only way in for the clients and for the
   triggers part. A client follows a run by asking for its events after the last one it saw. There
   is no push stream.
2. The CLI. Its commands call the API. Output is for people, and `--json` serves scripts.
3. `sous mcp`, which gives the API as tools to an agent outside sous.
4. The SDK, a typed client of the API.
5. The tools of an agent inside a step: a small MCP server the engine attaches to each session.
6. The connector protocol: `node <entry> <verb>`, JSON on stdin and stdout, with the verbs
   `describe`, `poll`, `receive` and `report`.
7. The harness interface, a library call inside the engine's worker.
8. Files. Workflows and triggers are YAML, agents are Markdown with frontmatter, and run state is
   plain files under `~/.sous`.
9. Server parts. `serve` takes parts that add calls under `/api/v1/<prefix>`, a raw entry under
   `/hooks/`, a tick of the timer and doctor checks. The triggers part is one.

## Rules that follow from the split

- Triggers call the engine only through the API, over loopback, with the server's token.
- Every start of a worker goes through the dispatcher: a new run, an answer to a waiting run, a
  resume and a recovery. Only `engine/src/dispatch.ts` imports the dispatcher and starts a worker.
- The dispatcher imports nothing of ours and touches nothing on the machine. It knows a run as an
  id with groups.
- Nothing waits on the dispatcher while it holds a run's lock.
- No tracker or code host code enters the engine, the dispatcher or the triggers part. It lives in
  connectors.
- Only the engine calls the harnesses.

## Where later parts attach

- An always-on server and a dashboard: the same server, reachable by a team, with login.
- Several machines: each runs the engine and pulls work from the dispatcher's queue.
- Observability: reads the run events and the run files.
- Governance: rules in the triggers part (who may start work) and in the dispatcher (limits).
- Isolation: changes where the engine puts a run.
- Secrets: a file under `~/.sous` on one machine, a secret manager in the cloud.
