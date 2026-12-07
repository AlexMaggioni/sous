# What the owner should check

The build made these choices without the owner, or found these things while it ran. The design
is `docs/features/schedules/DESIGN.md`, and `PLAN.md` beside it logs decisions 10 to 74, each made
without the owner. Read the log once. The items below are the ones to judge by eye or try by hand.

## Recovery, which the owner has not confirmed

- Stage 4 resumes a run whose worker died, at most three times, a minute apart. The plan built it
  as a stage of its own so that it is easy to take out. To remove it, delete
  `packages/cli/src/recovery.ts`, the `recover` call in `round()` in `schedules.ts`, the `resume`
  that `main.ts` gives `scheduleDeps`, and the tests `recovery.test.ts`,
  `recovery-errors.test.ts`, `round-recover.test.ts`, `round-recover-stop.test.ts` and
  `helpers/recovery.ts`. Gate 10 proves it, and `CHANGELOG.md` and `docs/reference.md` describe
  it.
- Recovery never resumes two kinds of run. One was interrupted before the first round on this home
  that wrote `recovery.json`. The other started outside a round, by `sous run` or the page, and its
  worker died within 30 seconds, before any round saw it running.
- A clean shutdown sends SIGTERM, which the worker takes as a stop. A run cut off by a shutdown
  ends stopped, and recovery leaves it. Only SIGKILL, SIGHUP, a crash or a power cut leave a run to
  resume.
- After a reboot, a new process can reuse a dead worker's pid. The run then reads as running, so
  recovery never resumes it, and a schedule whose last run it is keeps skipping. `sous resume` has
  the same limit.
- A `sous stop` or `sous resume` by hand while recovery resumes the run leaves the notes "(1 of 3)"
  and then "could not resume", and uses up one of the three tries.
- `sous _round` prints the runs it fired, never the runs it resumed. The notes in each run's thread
  show those.

## The service

- The service works in the person's home folder (decision 34). The page it serves lists the home
  folder as its first project.
- The service holds no token (decision 37). A person who logs in to Claude Code only through
  `CLAUDE_CODE_OAUTH_TOKEN` in their shell gets fired runs that fail at their first turn.
- Under launchd, the service's HOME is the person's real home, since the plist sets none. Gate
  11's by-hand check pointed `SOUS_HOME` and the login folders at a temporary home. To run it
  again on this Mac, run `SOUS_SERVICE_CHECK=1 bash docs/proof/schedules/gate-11.sh`.
- Linux is proven with stand-in `systemctl` scripts only. No real systemd ran the unit.
- A unit under a custom `XDG_CONFIG_HOME` works only when systemd's user manager has the same
  value.
- `service-command.test.ts` puts its stand-ins first on PATH, not alone on it as the design says.
  It runs only `status`, so nothing real loads.
- The help lost its "sous help" mention to fit the `sous service` line in 24 lines. The line now
  reads `sous service install|uninstall|status [--json], sous version`.
- The help names the `sous:` line, since gate 14 asks the help to describe both features
  (decision 73). Its line on members now reads "Members call handoff(to, message) and
  start(name, prompt) for a helper; sous: limits their commands." It is 100 columns, the most the
  help allows.

## Schedules

- The state file is `schedule-state.json`, not the design's first `schedules.json`, because 0.1.0
  kept a list there (decision 70). sous leaves 0.1.0's file as it is.
- A last-run record that does not parse makes its schedule add a skip at each of its minutes,
  with the parse error as the reason, until someone fixes or removes the record.
- `sous schedule` words a step of minutes, `*/n`, only when n divides 60. Other lines show as
  written.
- A workflow's page falls back to its file's base name when no workflow has that name, so a
  schedule's links work when `name:` differs from the file.

## The page, which has no mock for these parts

Look at each in light and dark, at full width and on a phone.

- Home's Next list, with the line "Schedules fire while this sous serve runs. sous service install
  starts it at each login." when no service is installed.
- A workflow's Schedule section, with Turn on, Turn off, and a held row's reason with Turn on
  again. A workflow in the home folder shows the command to type in a project instead of a
  button. Under the service, which serves from the home folder, the home folder's workflows also
  show as that project's, and they show the command too (decision 72).
- The page knows a project by its entry in `schedule-state.json`, as it knows one with a run
  (decision 71). So a project turned on in the terminal shows in the sidebar before its first run,
  and the page can start runs there.
- A held entry whose workflow file was deleted still has a Next row, and its link finds no page.
  `sous schedule off` in the terminal, in that project, takes it off Next.
- A workflow whose file has a problem shows no Schedule section (decision 67). So when a schedule
  is on and its file later breaks, the page offers no Turn off, and `sous schedule off` in the
  terminal is the way to stop it.
- Home's Next rows wrap at every width (decision 74). On a phone the other rows still end their
  right side in an ellipsis at half the width. A long project name puts "<project>, next at
  <time>" on a line of its own, aligned right, and a name with no place to break breaks mid-word.
- A fired run's mark, "Started by the schedule of triager at 15:00".
- Times read `15:00` for today, `Dec 7, 09:00` for another day, and `Dec 5 2025, 09:15` for
  another year.
- A Home row links as a whole.
- Home reads again each second. A workflow's page reads again only when its window comes back into
  focus, as the other catalog pages do (view decision 1). So on a page left open, the Schedule
  section's next time, a hold, and the list of last runs go stale until then.
- The browser story allows one console error, Chromium's "Failed to load resource ... 409" for a
  refused POST to `/schedules`. Any other console error fails it.
- The story makes Turn on refuse by rewriting the file without its `on:` block while the page is
  open, since no saved state makes the page offer a Turn on that sous refuses. It found that a
  refusal which hid the section showed no toast. The view now shows it.

## Agents and the scouts

- A Codex member works in Codex's sandbox, so a `sous run` or a note that writes `~/.sous` goes
  through Codex's approval (decision 39). Try a Codex scout on your real home by hand.
- The Linear scout's input is `linear_team`, since `--team` is a flag of `sous run` (decision
  69).
- The Linear and GitHub scouts in `examples/scouts` never ran, since they would change real
  tickets and issues. `sous check` passes on both. Try each on a team or repository you can spare.
