# The switch to the new engine

On 2026-12-04 the owner switched sous to the new engine: "swap the old engine for the new and
ensure sous uses the new engine. No more sous2 in CLI or anything like that." The new engine had
been built beside the old one as `sous2`, in `packages/engine2`, from
[the teams design](../features/teams/DESIGN.md). The switch came before the real
`implement-ticket` run and the week of use that the design asked for first. The design's section
"Decided at the switch" lists each choice the switch took.

"Before" is main at 7ddc2a42. "After" is the branch `switch-to-new-engine`.

## What changed

- `packages/engine`, `packages/view`, the old `packages/cli`, `docs/guide.md`, the golden files,
  the agent-native proofs, the JavaScript example workflows and the design docs of the old engine
  were deleted.
- `packages/engine2` moved to `packages/cli` with `git mv`, and every `sous2` name became `sous`.
- A name that stands for an old JavaScript workflow is refused with exit 2, and a test runs the
  built `sous` in a home that 0.1.0 left and checks that no old file changed.
- `@sous-run/engine` stays on npm at 0.1.0. A release publishes `@sous-run/cli` and
  `@sous-run/harnesses`.

## Numbers

| | Before | After |
| --- | --- | --- |
| Packages | engine, view, cli, engine2, harnesses | cli, harnesses |
| Source lines, without harnesses | 60,218 | 4,343 |
| Source lines of harnesses | 6,652 | 6,652 |
| Tests of the command's package | 117 in engine2 | 118 in cli |

At the head, `pnpm test` passed: 14 architecture tests, 356 harnesses tests and 118 cli tests,
with no failure. Live story 1 ran the built `sous` on the real `claude` 2.1.336, at low effort.
Run `20261204-125158-a8af` ended with `BANANA-7`, in 1 session with 2 answers, all on
`claude-haiku-5-5`, and 1 tool call, none to the advisor.
