#!/usr/bin/env bash
# Gate 14: the changelog, the skill, the help and examples/README.md describe both features. The
# Linear and GitHub scouts pass `sous check`.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-14.sh
#   KEEP_GOING=1 bash docs/proof/schedules/gate-14.sh   # run every step, even after a failure
# The two features are the `sous:` line, which limits the sous commands a member may call, and
# schedules: the `on:` block, `sous schedule`, `sous service` and the round in `sous serve`. The
# script reads CHANGELOG.md's 0.2.0 section, packages/cli/skill/sous/SKILL.md and
# examples/README.md for the facts that DESIGN.md's "The docs (stage 7)" asks of each, and checks
# the numbers and names they give against the code. It runs the built sous (world.sh) in a
# temporary home with a clean environment: `sous help`, then `sous check` on each scout in a
# project of its own. It runs no workflow and spends no tokens. Output goes to the terminal and to
# docs/proof/schedules/gate-14/run.log. It stops at the first failed step and exits non-zero,
# unless KEEP_GOING=1, which runs every step and still exits non-zero when one failed.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-14"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap drop_worlds EXIT

finish() {
  if [ "$failed" = 0 ]; then echo "gate 14: all steps passed" | tee -a "$LOG"; else echo "gate 14: FAILED, see $LOG" | tee -a "$LOG"; fi
  exit $failed
}

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
    [ "${KEEP_GOING:-}" = 1 ] || finish
  fi
}

echo "# gate 14, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# A doc's text as one line, with each run of white space as one space, so a phrase that wraps
# still matches.
flat() { tr '\n\t' '  ' | tr -s ' '; }

# says <text> <phrase>...: the text holds each phrase, word for word. It checks every phrase and
# names each one missing.
says() {
  local text="$1" phrase bad=0; shift
  for phrase in "$@"; do
    if printf '%s' "$text" | grep -qF -- "$phrase"; then
      echo "     says: $phrase"
    else
      echo "     MISSING: $phrase"; bad=1
    fi
  done
  return $bad
}

# code <file> <line>: a source file holds this text, so a doc's number or name is the code's.
code() {
  if grep -qF -- "$2" "$ROOT/$1"; then echo "     code: $1 has $2"; else echo "     WANT in $1: $2"; return 1; fi
}

# The changelog's 0.2.0 (unreleased) section.
CHANGES=$(awk '/^## 0\.2\.0 \(unreleased\)/{f=1;next} /^## /{f=0} f' CHANGELOG.md | flat)
SKILL=$(flat < packages/cli/skill/sous/SKILL.md)
EXAMPLES=$(flat < examples/README.md)

# 1. The changelog: the sous: line.
changelog_sous_line() {
  [ -n "$CHANGES" ] || { echo "     WANT a section ## 0.2.0 (unreleased)"; return 1; }
  says "$CHANGES" \
    'A `sous:` line, at the top of a workflow or on a member, sets which `sous` commands a member may call from its shell' \
    '`false` for none, or a list such as `[run, status]`' \
    'A refused call exits 2, and the run'"'"'s thread gets a note' \
    '`SOUS_RUN_ID` and `SOUS_MEMBER`' \
    'A helper whose workflow has no top line takes its starter'"'"'s line'
}
step "the changelog's 0.2.0 section describes the sous: line" changelog_sous_line

# 2. The changelog: schedules, sous schedule, the round in sous serve.
changelog_schedules() {
  says "$CHANGES" \
    '### Schedules' \
    'A workflow with an `on:` block runs on a schedule' \
    'a cron line of five fields in the machine'"'"'s local time' \
    '`inputs`, `hands_off` and `overseer`' \
    '`sous check` names a bad cron line' \
    '`sous schedule [on|off <workflow>] [--json]`' \
    '`sous schedule on <workflow>` turns the schedule on' \
    'While `sous serve` runs, it checks the schedules each 30 seconds' \
    'sous skips a minute while the schedule'"'"'s own last run is running' \
    'it fires once, for the last of them' \
    'is held until you turn it on again' \
    'say when nothing is awake to fire the schedules' || return 1
  code packages/cli/src/serve.ts 'const EVERY = 30_000;'
}
step "the changelog describes schedules, sous schedule and the round in sous serve" changelog_schedules

# 3. The changelog: sous service, recovery and the scouts.
changelog_service() {
  says "$CHANGES" \
    '`sous service install|uninstall|status [--json]`' \
    '`sous service install` installs a launchd agent on macOS, `run.sous.serve`, or a systemd user unit on Linux, `sous-serve.service`, that runs `sous serve --no-open` at each login' \
    '`sous service uninstall` removes it, and `sous service status` says whether it runs' \
    '`sous serve` resumes a run whose worker died' \
    'at most three times and at least a minute apart' \
    'Three scout examples: a textkit scout that claims the Todo tickets in `tickets/`' \
    'scouts for Linear and for GitHub issues' || return 1
  code packages/cli/src/service.ts 'const LABEL = "run.sous.serve";' || return 1
  code packages/cli/src/service.ts 'const UNIT = "sous-serve.service";' || return 1
  code packages/cli/src/recovery.ts 'const BOUND = 3;' || return 1
  code packages/cli/src/recovery.ts 'const WAIT_MS = 60_000;'
}
step "the changelog describes sous service, recovery and the three scouts" changelog_service

# 4. The skill: the sous: line, and the refusal a member sees.
skill_sous_line() {
  says "$SKILL" \
    '`sous: [run, status]` on a member, or at the top, lets it call only those `sous` commands from its shell, and `sous: false` none' \
    'No line means any command' \
    'A member with no line of its own takes the top line' \
    'exits 2 with a message that starts "The member <name> may"' \
    'never unset `SOUS_MEMBER` or `SOUS_RUN_ID`' || return 1
  code packages/cli/src/limits.ts 'throw new Usage(`The member ${mark.member} may call ' || return 1
  code packages/cli/src/limits.ts 'throw new Usage(`The member ${mark.member} may not call sous'
}
step "the skill describes the sous: line" skill_sous_line

# 5. The skill: how to turn a schedule on.
skill_schedule() {
  says "$SKILL" \
    '## Run it on a schedule' \
    'An `on:` block makes a workflow fire on a cron line, in the machine'"'"'s local time. Quote the line' \
    'on: schedule: "0 * * * *"' \
    'hands_off: true' \
    'Run `sous schedule on <name>` in the project to turn it on, `sous schedule off <name>` to turn it off, and `sous schedule` to list each schedule' \
    'A schedule fires only while `sous serve` runs' \
    'When the command says "Nothing fires schedules now", tell the user to run `sous serve`, or `sous service install` to start it at each login' \
    'Install the service only when the user asks' || return 1
  code packages/cli/src/schedules.ts 'const NOTICE = "Nothing fires schedules now.'
}
step "the skill says how to turn a schedule on" skill_schedule

# 6. The skill: how to write a scout.
skill_scout() {
  says "$SKILL" \
    'A scout is a workflow on a schedule that finds work and starts a run for each item with `sous run <workflow> --ticket "<text>"`' \
    'Give it `place: folder` and `sous: [run, status]`, and `hands_off: true` in its `on:` block' \
    'Have it claim each item before it starts the run' \
    'three scouts, for a folder of tickets, Linear and GitHub'
}
step "the skill says how to write a scout" skill_scout

# 7. The help: the two command lines, run with the built cli in a temporary home.
HELP=""
help_lines() {
  new_world
  call help
  want_code 0 || return 1
  [ -z "$ERR_" ] || { echo "     WANT no stderr"; return 1; }
  HELP=$OUT_
  echo "$HELP" | sed 's/^/     help: /'
  local line
  for line in \
    '  sous schedule [on|off <workflow>] [--json]   turn a workflow'"'"'s schedule on or off, or list them' \
    '  sous service install|uninstall|status [--json], sous version   sous serve at login; the version'; do
    if echo "$HELP" | grep -qxF -- "$line"; then echo "     has the line: $line"; else echo "     WANT the line: $line"; return 1; fi
  done
}
step "sous help has the sous schedule and sous service lines" help_lines

# 8. The help: 24 lines of at most 100 columns, counted in characters.
MAX_LINES=24
MAX_COLS=100
help_size() {
  [ -n "$HELP" ] || { echo "     WANT the help from the step before"; return 1; }
  local size; size=$(printf '%s\n' "$HELP" | "$NODE" -e 'const t=require("fs").readFileSync(0,"utf8").replace(/\n$/,"").split("\n");console.log(t.length, Math.max(...t.map(l=>[...l].length)))')
  local lines=${size% *} cols=${size#* }
  echo "     measured: $lines lines, the longest $cols columns (bars: $MAX_LINES lines, $MAX_COLS columns)"
  [ "$lines" -le "$MAX_LINES" ] && [ "$cols" -le "$MAX_COLS" ]
}
step "sous help stays at 24 lines of at most 100 columns" help_size

# 9. The help: the sous: line. The gate asks the help to describe both features, and the sous: line
# is one. It passes when a line of the help names the key `sous:` with what it limits.
help_sous_line() {
  [ -n "$HELP" ] || { echo "     WANT the help from the step before"; return 1; }
  local found; found=$(echo "$HELP" | grep -F 'sous:' | grep -Ei 'member|command|call')
  if [ -n "$found" ]; then echo "     describes the sous: line: $found"; else echo "     WANT a line of sous help that names the sous: line of a workflow, which limits the sous commands a member may call. No line of the help has 'sous:'."; return 1; fi
}
step "sous help describes the sous: line" help_sous_line

# 10. examples/README.md: the three scouts, with the sous: line and the schedule.
examples_readme() {
  says "$EXAMPLES" \
    '### The scout' \
    '`scout.md` runs at the top of each hour, hands-off' \
    'claims it by changing the line to `Status: In progress`, and starts a ticket run' \
    'Its `sous: [run, status]` line lets it call only those two commands' \
    'TK-3 says `Status: Backlog`, so the scout leaves it' \
    'sous schedule on scout' \
    'while sous serve runs' \
    '## Scouts' \
    '`linear-scout.md` reads the Todo issues of a Linear team through the Linear MCP server, moves each to In Progress, then runs `sous run <workflow> --ticket <key>`' \
    '`linear_team`, a team key such as `ENG`, and `workflow`, `factory` by default' \
    '`github-scout.md` lists the open issues of the repository with the label `sous`' \
    'It adds the label `sous-claimed` to each and skips those that have it' \
    '`label`, `sous` by default, and `workflow`, `ticket` by default' \
    'set its inputs in its `on:` block' \
    'sous schedule on linear-scout' \
    'Under `sous service`, the scout finds `gh` through the PATH that `sous service install` saved' || return 1
  local f
  for f in examples/textkit/.sous/workflows/scout.md examples/scouts/.sous/workflows/linear-scout.md examples/scouts/.sous/workflows/github-scout.md; do
    [ -f "$ROOT/$f" ] && echo "     exists: $f" || { echo "     WANT the file $f"; return 1; }
  done
}
step "examples/README.md describes the three scouts, with their sous: line and schedule" examples_readme

# checked <name>: `sous check <name>` in the world's project exits 0 and says the file is fine.
checked() {
  call check "$1"
  want_code 0 || return 1
  [ "$OUT_" = "$W/project/.sous/workflows/$1.md is fine." ] || { echo "     WANT: $W/project/.sous/workflows/$1.md is fine."; return 1; }
  [ -z "$ERR_" ] || { echo "     WANT no stderr"; return 1; }
}

# 11. The Linear and GitHub scouts, as written, in a project that holds only them.
scouts_check() {
  new_world
  mkdir -p "$W/project/.sous/workflows"
  cp "$ROOT/examples/scouts/.sous/workflows/linear-scout.md" "$ROOT/examples/scouts/.sous/workflows/github-scout.md" "$W/project/.sous/workflows/"
  checked linear-scout || return 1
  checked github-scout || return 1
  [ -z "$(ls "$W/sous/runs" 2>/dev/null)" ] || { echo "     WANT no run in the home"; return 1; }
  echo "     no run in the home"
}
step "the Linear and GitHub scouts pass sous check" scouts_check

# 12. The textkit scout, in the copy that examples/setup-textkit.sh makes.
textkit_check() {
  new_world
  rm -rf "$W/project"
  sh "$ROOT/examples/setup-textkit.sh" "$W/project" || return 1
  printf '.sous/\n.claude/\n.codex/\n' > "$W/project/.git/info/exclude"
  checked scout || return 1
  [ -z "$(git -C "$W/project" status --porcelain)" ] || { echo "     WANT the copy unchanged"; git -C "$W/project" status --porcelain; return 1; }
  echo "     the copy is unchanged"
  [ -z "$(ls "$W/sous/runs" 2>/dev/null)" ] || { echo "     WANT no run in the home"; return 1; }
  echo "     no run in the home"
}
step "the textkit scout passes sous check" textkit_check

finish
