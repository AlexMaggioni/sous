# Story 3, gate 4: open point 8, "ready" and no login

Verdict: passed, at commit cd673c99, on 2026-12-10.

> 4. Open point 8. On a temporary HOME with no login, and empty CLAUDE_CONFIG_DIR and CODEX_HOME
>    folders of their own, record what `claude` and `codex` print for a version, for a model list
>    (the way sous asks each program for its models), and for a turn, and what
>    `sous catalog` and `sous catalog --json` report. Then say whether "ready" in the catalog means
>    less than "logged in", and compare what you saw with what section 3's point 8 and section 14's
>    risk "'Ready' is not 'logged in'" now say (ticket 7 wrote them). Never log out the real Claude
>    Code or Codex. Write nothing into the real home folder.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/dynamic-workflows/story-3-4.sh
```

It needs no login and spends no tokens, since every turn fails before it reaches a model. It took
about 33 seconds.

## How it runs

`world.sh` makes a temporary folder with a scratch project. The script makes `HOME`,
`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `SOUS_HOME` and `TMPDIR` inside it, all empty. Each command runs
under `env -i` with only those, `PATH`, `USER`, `LOGNAME` and `LANG`. `PATH` holds the world's own
`bin` (the branch's `sous`, and links to the real `claude` and `codex` programs), node's folder and
the system folders. No API key, token or login of the person's reaches the commands. Nothing logs
the real programs out: the commands only read their own empty folders. `USER` stays, so a program
that looks for its login in the macOS keychain looks where it would for the person.

Each command's stdout, stderr, exit code and seconds are in [outputs/](story-3-4/outputs). The
log is [run.log](story-3-4/run.log), and the records of the two `sous run` are in
[records/](story-3-4/records). `check-3.mjs point8` reads the outputs.

## What each program and sous report

| Command | What came back | Exit |
| --- | --- | --- |
| `claude --version` | `2.1.341 (Claude Code)` | 0 |
| `claude auth status` | `"loggedIn": false`, `"authMethod": "none"`, with the temporary config folder | 1 |
| Claude Code's model list, as sous asks for it (the SDK's `supportedModels()`, through the `harnesses` package) | 5 models in 67 ms: default, opus, fable, sonnet, haiku | 0 |
| `claude -p "Reply ok" --model haiku --effort low` | `Not logged in · Please run /login`, at once | 1 |
| `codex --version` | `codex-cli 0.169.0` | 0 |
| `codex login status` | `Not logged in` | 1 |
| Codex's model list, as sous asks for it (app-server `model/list`, no hidden ones) | 9 models in 114 ms: gpt-6.1-sol, gpt-6-astra, gpt-6-sol, gpt-6-luna, gpt-5.6-sol, gpt-6.1-terra, gpt-5.6-terra, gpt-5.6-luna, gpt-5.5 | 0 |
| `codex debug models` | 12 models: the 9, and gpt-daybreak-blue-latest, gpt-daybreak-red-latest and codex-auto-review, which `model/list` hides | 0 |
| `codex exec -m gpt-6-luna -c model_reasoning_effort=low "Reply ok"` | 5 reconnects over a WebSocket, a fall back to HTTPS, 4 more reconnects, then `unexpected status 401 Unauthorized: Missing bearer or basic authentication in header`, after 15 s. No usage limit is named, so the turn never reached the account | 1 |
| `sous catalog` | `claude ready Claude Code 2.1.341` with its 5 models and efforts, `codex ready Codex 0.169.0` with its 9 models and efforts | 0 |
| `sous catalog --json` | `"state": "ready"` for both, with version 2.1.341 and 5 models, and 0.169.0 and 9 models | 0 |
| `sous run --json --wait` on Claude Code | status failed, `agent: Not logged in · Please run /login (auth)`, after 1 s | 1 |
| `sous run --json --wait` on Codex | status failed, `agent: unexpected status 401 Unauthorized: ... (failed)`, after 15 s | 1 |

Neither program found a login in the macOS keychain: both status commands say they are not logged
in, and both turns failed on the login. After the run, the temporary `claude-config/.credentials.json`
and `codex-home/auth.json` do not exist.

## Does "ready" mean less than "logged in"

Yes, on both programs. `sous catalog` calls Claude Code and Codex ready and exits 0, while each
program's own status command says it is not logged in and each turn fails on the login. sous
calls a harness ready when the program is found, its version is supported, and it lists its
models. A logged-out program still lists its models, so the catalog can't tell.

sous names the two failures differently. Claude Code's turn fails with the kind `(auth)`. Codex's
401 fails with the kind `(failed)`, so sous does not read it as a login problem.

## Against the design

Section 3's point 8 and section 14's risk "'Ready' is not 'logged in'"
(docs/features/dynamic-workflows/DESIGN.md:107-134 and 1400-1404) match what this run saw: the
versions, the status commands and their exit codes, the 5 Claude Code models, `codex debug models`
listing 12, both turns' messages, `ready` in both catalog forms, and the two `sous run` failures
with `(auth)` and `(failed)`. Two details differ a little:

- The design says the Codex turn "retries five times over a WebSocket and five over HTTPS, then
  prints 401 ... after about 20 seconds". This run saw five over the WebSocket and four over HTTPS,
  in 15 seconds.
- The design doesn't say how many models the catalog shows for Codex. It shows 9, the ones
  app-server's `model/list` gives, while `codex debug models` lists 12.

## Cases

| Case | Result |
| --- | --- |
| a version from each program | passed |
| a model list from each program, the way sous asks | passed |
| a turn on each program | passed: each fails on the login and the outputs keep what it printed |
| `sous catalog` and `sous catalog --json` | passed: both say ready for both programs |
| whether "ready" means less than "logged in" | passed: it does, on both |
| the comparison with the design | passed: it matches, with the two details above |
| the real logins untouched, nothing written in the real home | passed: every command ran on the temporary folders, and the person's own Claude Code and Codex stayed logged in (gate 1, 2 and 3's runs after this one used them) |

## Dynamic

This gate starts no lead and no helper, so no shape is chosen. The two `sous run` came from
prompts, and their records hold one member each.

## Could the script fail

The step "the check fails on outputs where Claude Code is logged in and Codex is not ready" copies
the outputs, writes `"loggedIn": true` into Claude Code's status and gives Codex the state
`failing` with no models in `sous catalog --json`. `check-3.mjs point8` on them exited 1, on
Claude Code's status, on Codex's catalog state, and on "'ready' means less than 'logged in'"
([could-fail.txt](story-3-4/could-fail.txt)).

## Notes

- No model answered, so this gate cost nothing.
- The outputs pass through `redact` in `world.sh`. No line was cut. The paths in them are in the
  temporary world. The Codex outputs hold a request id and a cf-ray from the 401, which are not
  secrets.
- Finding, outside the gate: `sous catalog` says `ready` for a logged-out program, as the design's
  open point 8 expects. In packages/cli/src/catalog.ts:552-576, `harnessLine` calls a program
  ready once it lists its models. A lead that picks a program from the catalog learns it is
  logged out only when its helper's first turn fails.
- The model lists depend on the login. Logged out, Claude Code lists 5 models and Codex 9. With
  the person's login, in gate 2b's world at 19:13 UTC, `sous catalog` listed 15 for Claude Code
  and 2 for Codex, `gpt-6-luna, gpt-5.6-luna` ([story-3-2b/run.log](story-3-2b/run.log), lines
  8 and 10). So a logged-out catalog can name a Codex model, such as gpt-6-sol, that the
  person's account does not list.
