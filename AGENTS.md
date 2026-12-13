# Repository agent instructions

This repository is sous: a command that runs workflows of agent sessions, scripts and approvals in
the background, on one person's own machine. `NOTICE` names the code it started from.

## What to read first

- `README.md`: what sous does, how to install it, and a tour of the features.
- `docs/features/steps/DESIGN.md`: how a run works, and each choice made while building it.
- `docs/reference.md`: every command, file, API call and MCP tool.
- `docs/history/`: how the code came to its shape, and the proofs that the behavior held.

The code and its tests are the current state. When prose and code disagree, fix the prose.

## Rules

- The repository has thirteen packages in `packages/`:
  - `engine`: the runs, the workflow reader and the server.
  - `harnesses`: a turn on Claude Code or Codex.
  - `dispatcher`: which run begins when, as pure code with no file, process or network.
  - `sdk`: the API's types and its client.
  - `triggers`: the server part that turns clocks, polls and webhooks into run requests and
    reports back.
  - `connector`: the protocol a connector program answers, the helper to write one, and the kit
    that checks one.
  - `connector-clickup`, `connector-github`, `connector-gitlab`, `connector-jira` and
    `connector-linear`: one connector each, for that service's tasks or issues.
  - `cli`: the `sous` command, `sous mcp` and the skill.
  - `view`: the page `sous serve` sends.

  The architecture test keeps their imports, outside libraries and exports in line.
- The architecture test lives in `test/architecture.test.mjs`. Change its tables only in a commit
  of their own, and never to turn a red test green.
- Keep the default tests deterministic and free of credentials. Live tests stay behind their
  environment variables.
- Tests never write into the real home folder. Each package's test script runs on a temporary
  HOME and login folders, with no Claude token (`test/with-temp-home.mjs`). A test that needs a
  folder makes its own. To run one test file, start it through that script too. The header of
  `test/with-temp-home.mjs` shows how.
- A helper that two test files of a package need goes in that package's `test/helpers/`. A test
  never imports a path in another package.
- Never weaken a test to make a change pass.
- Keep docs plain and short. No emojis.
- `docs/proof/` and `docs/history/` record past runs. Leave their old names as they are. The
  designs in `docs/features/` other than `steps` describe sous before the step model.

## Development

- Node.js 22 or newer and pnpm 10. Run commands from the repository root.
- `pnpm install`, then `pnpm build`.
- While iterating, run one package's tests, for example `pnpm --filter @sous-run/cli test`. That
  does not type-check. `pnpm typecheck` does.
- Before pushing, run `pnpm test`. It builds every package, type-checks them, then runs every
  test. The page's browser stories need Chromium once:
  `pnpm --filter @sous-run/cli exec playwright install chromium`.
- `pnpm install` sets `core.hooksPath` to `.githooks`. The pre-push hook there runs `pnpm test`
  and stops the push when it fails. It skips deleted branches and pushes with no new commit.
  `git push --no-verify` skips it.
- A release is `pnpm release <version>` on `main`, after a `## <version> (unreleased)` section in
  `CHANGELOG.md`. Pushing the tag it makes publishes. `CONTRIBUTING.md` has the rest. Never
  publish by hand.
