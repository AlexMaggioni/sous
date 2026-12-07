# Gate 11: the service on macOS and Linux

Verdict: passed, at commit 116d2178, and again at 6e158ed8 after a fix to step 6's list. The
by-hand check passed once on this Mac at 2026-12-07T03:37Z.

> 11. Install and uninstall write and remove the right file on macOS and on Linux, with stand-ins
>     for `launchctl` and `systemctl`. No test loads a real service. Once, by hand on this Mac, a
>     service under a temporary label and a temporary home fires a schedule, and is then removed.

The service is the one `DESIGN.md` gives under "The service (stage 5)" and "Settled before the
build", with decisions 57 to 61.

Rerun it from the repository root, after `pnpm install` and `pnpm build`:

```sh
bash docs/proof/schedules/gate-11.sh                       # the part on the stand-ins
SOUS_SERVICE_CHECK=1 bash docs/proof/schedules/gate-11.sh  # and the by-hand check, macOS only
```

The stand-in part runs the built `packages/cli/dist/cli.js` as `sous service install`, `uninstall`
and `status`, with and without `--json`, in a new temporary home per case (`world.sh`). The PATH of
each call starts with a folder of stand-in `launchctl` and `systemctl` scripts. They log each call,
and answer `print` and `is-active` with "state = running" or "active" when the case says the job
runs. Before each call the script checks that both names resolve to the stand-ins, and runs nothing
when they do not. Linux runs on this Mac: a `NODE_OPTIONS` preload sets `process.platform` to
`linux`, and stays out of `process.execArgv`, so the program in the file is the one `main.ts`
builds. Eight tokens and keys sit in the environment of every call, among them
`CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`.

With `SOUS_SERVICE_CHECK=1` it also runs the by-hand check of decision 61, with the real
`launchctl`. It makes a temporary folder with a user home, a `SOUS_HOME` whose `config.json` points
at the fakes of `test/fakes`, and a project whose workflow `tick` has `schedule: "* * * * *"` and a
fake rule that hands off to done. It turns the schedule on, then calls `installService` with
`serviceSetup`'s setup, the label `run.sous.serve.check`, and `FAKE_RULES` and `FAKE_LOG` beside the
kept variables. So the plist sits in the temporary home's `Library/LaunchAgents`, and launchd
bootstraps it from there. A trap runs `sous stop` on each run of the check, calls
`uninstallService`, boots the label out, and removes the folder, whatever happens.

The script writes [gate-11/run.log](gate-11/run.log), and the by-hand check's whole output to
[gate-11/live.log](gate-11/live.log). It exits non-zero when any step fails. The by-hand check
waits up to 150 seconds for the next minute, and its run came 62 seconds after the install.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| macOS install writes the right file | step 1: exit 0 and "The sous service runs sous serve at each login, and runs now. Its file is `<home>/Library/LaunchAgents/run.sous.serve.plist`." The file equals the design's plist line for line: the label, the node and real cli paths, `serve`, `--no-open`, PATH, `SOUS_HOME`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, the home as working folder, `RunAtLoad`, `KeepAlive`, `ThrottleInterval` 10 and `serve.log`. `plutil -lint` reads it. The one call is `launchctl bootstrap gui/501 <file>` | passed |
| macOS second install | step 1: `install --json` prints `{ file, label, program, path }`, and the calls are `launchctl bootout gui/501/run.sous.serve`, then the bootstrap | passed |
| macOS status | step 1: the four lines "Service file", "PATH", "Running: yes" and "sous serve: awake at http://127.0.0.1:4318/", the call `launchctl print gui/501/run.sous.serve`, and `--json` with the seven keys of the design in order | passed |
| macOS uninstall removes the file | step 1: exit 0, "The sous service is removed. Its file was `<file>`.", the call `launchctl bootout gui/501/run.sous.serve`, and no file after. Again: "No sous service is installed." with no call. `uninstall --json` prints `{"removed":"<file>"}`, then `{"removed":null}`. The LaunchAgents folder is empty after | passed |
| Linux install writes the right file | step 2: with `XDG_CONFIG_HOME` set, the unit is `$XDG_CONFIG_HOME/systemd/user/sous-serve.service`. Without it, `<home>/.config/systemd/user/sous-serve.service`. Each equals the design's unit line for line, with one `Environment=` line per kept variable. The calls are `systemctl --user daemon-reload`, then `systemctl --user enable --now sous-serve.service` | passed |
| Linux second install, status and uninstall | step 2: a second install calls `disable --now` first. Status reads "Running: yes" from `is-active`. Uninstall calls `disable --now`, removes the file and leaves the folder empty. No LaunchAgents folder appears | passed |
| The 0.1.0 refusal | step 3: with `run.sous.daemon.plist` there, install exits 1 and prints to stderr "A sous 0.1.0 service is still installed at `<path>`. Remove it first:", then `launchctl bootout gui/501/run.sous.daemon` and `rm <path>`. On Linux, with `sous.service`, the lines are `systemctl --user disable --now sous.service` and `rm <path>`. Under `--json` it is the same, with nothing on stdout. No file is written, no stand-in runs, and the old file is unchanged. Status names the old file on its last line and in `old` | passed |
| A failed load | step 4: a stand-in that exits 5 makes install exit 1 with "sous wrote `<file>`, and `<command>` exited with 5: proof: bootstrap refused" (or `enable` on Linux). The file stays, and status shows it | passed |
| No token reaches either file | steps 1, 2 and 5: no token's name or value is in the plist or the unit. Each holds only PATH, `SOUS_HOME`, `XDG_CONFIG_HOME`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, and nothing of the platform preload | passed |
| No test loads a real service | steps 6 to 8: only `service.test.ts` and `service-command.test.ts` name `launchctl`, `systemctl` or the service's functions in code. Another test file may name them only in a comment, as `serve-service.test.ts` does. `service.test.ts` sets its PATH to an empty folder before it makes a stand-in, and passed 18 of 18, then 20 of 20 at 6e158ed8. `service-command.test.ts` installs nothing, and passed 3 of 3. Step 9: `launchctl print` of `run.sous.serve`, `run.sous.daemon` and `run.sous.serve.check` exits 113 before and after, and the real `~/Library/LaunchAgents` holds no sous file before and after | passed |
| By hand, a service fires a schedule | live.log: `launchctl print gui/501/run.sous.serve.check` failed before. After `installService`, launchd printed "state = running", the plist's path under the temporary home, and pid 39308. `serve.json` names pid 39308, its parent is `/sbin/launchd`, and its working folder is the temporary home. Run `20261206-223813-ffdb` started 62 s after the install, with `schedule: {"workflow":"tick","minute":"2026-12-07T03:38:00.000Z", ...}`. `sous wait` exited 0 with the fake's handoff "The time is now.", and status says "Started by the schedule of tick at 2026-12-06 22:38." | passed |
| By hand, then removed | live.log: the trap stopped the run, `uninstallService` printed `{"removed": "<plist>"}`, and `launchctl print gui/501/run.sous.serve.check` failed after ("Bad request."). The temporary folder is gone, no process of the check is left, and the real jobs and LaunchAgents folder are as they were | passed |

The script ran twice on the stand-ins at 116d2178, and every step passed both times. The by-hand
check ran once, in a third run with `SOUS_SERVICE_CHECK=1`, and every step of that run passed too.
`run.log` is from the last run on the stand-ins, so its by-hand line says skipped.

At 6e158ed8 step 6 failed. Stage 6 added `serve-service.test.ts` (366d9f26), and its header
comment says it "never runs launchctl or systemctl", so the step's list had a third file. That
test writes and removes the plist or unit under a temporary home, and calls only `serviceSetup`
and `serviceInstalled`, which checks that the file exists. So it runs neither command. Step 6 now
lets another test file name the words in a comment, and fails when a line of its code names them.
A probe file with a call to `serviceStatus` was caught, and then deleted. With that change every
step passed at 6e158ed8.

## Could the script fail

In a scratch copy of the repository, one change at a time in `packages/cli/dist/service.js`:

- `serviceSetup` keeps `CLAUDE_CODE_OAUTH_TOKEN`: steps 1, 2 and 5 failed, with "WANT the plist",
  "WANT the unit" and "WANT plist variables".
- Install no longer unloads its own file first: steps 1 and 2 failed, with "WANT calls" and the
  bootout or `disable --now` missing before the load.

The other steps passed each time. The copy was deleted, and the code was not changed.

## Coverage

- Linux runs only on stand-ins, on this Mac, with `process.platform` set by a preload. No real
  systemd ran, as `DESIGN.md` says for `owner-check.md`.
- The check's plist sets no `HOME`, as a real install sets none. So the serve under launchd had the
  real home as `HOME`, with `SOUS_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `XDG_CONFIG_HOME` all
  under the temporary folder.
- The by-hand check printed one line, "the turn the fake answered: {}", from a print that read the
  wrong field of `FAKE_LOG`. The script no longer prints it. The fake's handoff message in `sous
  wait` shows that the fake read `FAKE_RULES` under launchd.
- `service-command.test.ts` puts its stand-ins first on the real PATH, not alone as "Settled before
  the build" says. Its tests only run `status`, and none installs.
