# Contributing

[AGENTS.md](AGENTS.md) has the rules for working on the code. They hold for people and for agents.

## Build from source

You need Node.js 22 or newer and pnpm 10:

```sh
git clone https://github.com/AlexMaggioni/sous.git
cd sous
pnpm install
pnpm build
cd packages/cli && pnpm link --global
```

`pnpm link --global` puts this build's `sous` on your PATH. If pnpm asks for a global bin folder,
run `pnpm setup` once and open a new shell. To update the build, run `git pull`, then
`pnpm install` and `pnpm build`.

sous is developed on macOS, and CI runs the tests on Linux.

## Packages

| Package | What it does |
| --- | --- |
| [`packages/engine`](packages/engine) | the runs and their workers, the workflow and agent files, the tools the agents call, and the server with its API |
| [`packages/harnesses`](packages/harnesses) | runs a turn on Claude Code, through the Claude Agent SDK, or on Codex, through `codex app-server` |
| [`packages/sdk`](packages/sdk) | the types of the API, the client that calls it, and `connect`, which finds or starts the server |
| [`packages/cli`](packages/cli) | the `sous` command, `sous mcp` and the skill, which call the server through the SDK's client. `sous serve` runs the engine's server with the triggers part |
| [`packages/view`](packages/view) | the page `sous serve` sends, in React. It is private, and the cli package carries its build |
| [`packages/dispatcher`](packages/dispatcher) | the queue and the caps: which run begins when. The engine keeps its queue in a file and starts each run it says |
| [`packages/triggers`](packages/triggers) | the part `sous serve` runs for triggers: it reads `.sous/triggers.yaml`, turns clocks, polls and webhooks into run requests and sends reports back. It reaches the engine only through the API |
| [`packages/connector`](packages/connector) | the protocol a connector program speaks, `defineConnector` to write one, and the kit `sous connector check` runs |
| [`packages/connector-clickup`](packages/connector-clickup) | the connector for ClickUp tasks |
| [`packages/connector-github`](packages/connector-github) | the connector for GitHub issues |
| [`packages/connector-gitlab`](packages/connector-gitlab) | the connector for GitLab issues |
| [`packages/connector-jira`](packages/connector-jira) | the connector for Jira issues |
| [`packages/connector-linear`](packages/connector-linear) | the connector for Linear issues |

An architecture test keeps the packages in line: what each may import, which outside libraries it
uses and what it exports.

## Tests

Run `pnpm test` from the repository root. It builds every package, type-checks them, then runs the
architecture test and every package's tests. It needs no credentials and starts no real agent.
The runs use the fake programs in `test/fakes`. The page's browser stories need Chromium, which
`pnpm --filter @sous-run/cli exec playwright install chromium` installs once.

The live tests in `packages/harnesses/test/live` run a real `claude` or `codex`, on its smallest
model at low effort. Each one runs only with its own variable, such as `SOUS_LIVE_HOLD=1`, and its
header shows how. The last test of `packages/cli/test/pack.test.ts` packs `sous` and installs it
from the npm registry, with `SOUS_PACK=1`.

`pnpm install` points git at the hooks in `.githooks`. The pre-push hook runs `pnpm test` and stops
the push when it fails.

## Releases

A release is one version for the published packages, `@sous-run/cli`, `@sous-run/connector`,
the five first-party connectors `@sous-run/connector-clickup`, `-github`, `-gitlab`, `-jira` and
`-linear`, `@sous-run/dispatcher`, `@sous-run/engine`, `@sous-run/harnesses`, `@sous-run/sdk` and
`@sous-run/triggers`. Write its section in `CHANGELOG.md` as
`## 0.4.0 (unreleased)`. Then, on an up-to-date `main`:

```sh
pnpm release 0.4.0
git push origin HEAD:release-0.4.0
gh pr create --base main --head release-0.4.0 --title "Release 0.4.0" --body "Release 0.4.0."
```

`pnpm release` dates the section, sets the version, commits and tags `v0.4.0`. `main` takes changes
only through a pull request. Once the pull request's checks pass, merge it with a merge commit, so
the tagged commit is on `main`. Then push the tag:

```sh
git push origin v0.4.0
```

The tag starts `.github/workflows/release.yml`, which runs the tests, publishes to npm and makes the
GitHub release. It skips a package whose version npm has already. A version such as `0.4.0-rc.1`
goes to npm's `next` tag.

The workflow publishes through npm's trusted publishing, so the repository stores no npm token.
Trusted publishing can't publish a package's first version. npm adds a trusted publisher only to a
package that already exists on the registry, and a package exists only once a first version of it
is published. The workflow has no npm token, so it can't publish that first version either.

Ten published packages aren't on npm yet: `@sous-run/sdk`, `@sous-run/connector`, the five
first-party connectors, `@sous-run/dispatcher`, `@sous-run/triggers` and `@sous-run/engine`. The
workflow publishes `@sous-run/connector` first, so until it exists the tag's workflow fails before
it publishes anything. Before the first tag that carries these packages, the owner puts a first
version of each on npm from the owner's own account in the `sous-run` org. Then, under each
package's Settings, the owner adds a trusted publisher: GitHub Actions, the repository
`AlexMaggioni/sous`, the workflow `release.yml`. That step is the owner's alone. Nobody else
publishes by hand, and an agent never does.

npm drops a new trusted publisher that no publish uses within 2 days, so push the tag within 2 days
of adding them. For a package npm has already, check before the tag that its Settings still name
that trusted publisher. Every later version goes out through the tag alone.
