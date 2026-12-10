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
| [`packages/cli`](packages/cli) | the `sous` command: runs, their workers, the tools the agents call, and the page |
| [`packages/harnesses`](packages/harnesses) | runs a turn on Claude Code, through the Claude Agent SDK, or on Codex, through `codex app-server` |
| [`packages/view`](packages/view) | the page `sous serve` sends, in React. It is private, and the cli package carries its build |

An architecture test keeps the three in line: what each may import, which outside libraries it uses
and what it exports.

## Tests

Run `pnpm test` from the repository root. It builds every package, type-checks them, then runs the
architecture test and every package's tests. It needs no credentials and starts no real agent.
The runs use the fake programs in `test/fakes`. The page's browser stories need Chromium, which
`pnpm --filter @sous-run/cli exec playwright install chromium` installs once. The cli's stories
also run on the real `claude`, on Haiku at low effort, with `SOUS_LIVE=1`. The header of
`packages/cli/test/live/stories.test.ts` shows how. The walk-throughs of dynamic workflows in
`packages/cli/test/live/walkthroughs.test.ts` run the same way on `claude` and `codex`, with Codex
on its lightest model at low effort.

`pnpm install` points git at the hooks in `.githooks`. The pre-push hook runs `pnpm test` and stops
the push when it fails.

## Releases

A release is one version for the two published packages, `@sous-run/cli` and
`@sous-run/harnesses`. Write its section in `CHANGELOG.md` as `## 0.2.0 (unreleased)`, then run
`pnpm release 0.2.0` on `main`. That dates the section, sets the version, commits and tags
`v0.2.0`. Pushing the tag starts `.github/workflows/release.yml`, which runs the tests, publishes
to npm and makes the GitHub release. A version such as `0.2.0-rc.1` goes to npm's `next` tag.

The workflow publishes through npm's trusted publishing, so the repository stores no npm token.
npm only lets a package that exists name its trusted publisher, so a new package's first version
goes out by hand, once, from a machine logged in to npm with an account in the `sous-run` org:

```sh
pnpm install && pnpm build
pnpm release 0.1.0
for name in harnesses cli; do (cd packages/$name && pnpm publish --access public); done
git push origin main v0.1.0
```

Then, on npmjs.com, open each package. Under Settings, add a trusted publisher: GitHub Actions,
the repository `AlexMaggioni/sous`, the workflow `release.yml`. Every later version goes out
through the tag alone.
