#!/usr/bin/env bash
# Gate 3: the marker reaches a real shell. A live story on Claude Code, on Haiku at low effort, and
# one on the lightest Codex model, each show a refusal from a member's own shell.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-03.sh                # the part on the fake programs
#   SOUS_LIVE=1 bash docs/proof/schedules/gate-03.sh    # and live stories 18 and 19
# Without SOUS_LIVE=1 it drives the built sous on the fake claude and codex in a temporary home
# (world.sh): the marker in a turn's shell on each, and in a session that `sous join` opens. With
# SOUS_LIVE=1 it also runs stories 18 (Claude Code, haiku, low effort) and 19 (Codex, gpt-6-luna,
# low effort) of packages/cli/test/live/stories.test.ts, with your own login. They spend tokens on
# those two models only. Claude Code and Codex keep the two sessions in your CLAUDE_CONFIG_DIR and
# CODEX_HOME, as for any session. sous's own home stays under the temporary folder.
# Output goes to the terminal and to docs/proof/schedules/gate-03/run.log, and the live stories'
# whole output to docs/proof/schedules/gate-03/live.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-03"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap drop_worlds EXIT

step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
  fi
}

# Runs test files through the temp-HOME wrapper. It fails when no test ran or any failed, so a
# name pattern that matches nothing does not pass.
cli_test() {
  local tmp; tmp=$(mktemp "${TMPDIR:-/tmp}/sous-proof-test.XXXXXX")
  (cd "$ROOT/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@") > "$tmp" 2>&1
  local code=$?
  cat "$tmp"
  local passed; passed=$(sed -n 's/^ℹ pass \([0-9]*\)$/\1/p' "$tmp")
  rm -f "$tmp"
  [ "$code" = 0 ] && [ "${passed:-0}" -gt 0 ]
}

echo "# gate 03, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ), SOUS_LIVE=${SOUS_LIVE:-unset}" | tee -a "$LOG"

# The turn's shell: it keeps its marker, then calls sous discard, which the line leaves out.
SHELL_RUN='printf "%s %s" "$SOUS_MEMBER" "$SOUS_RUN_ID" > OUTDIR/env; sous discard r-none > OUTDIR/out 2> OUTDIR/err; echo $? > OUTDIR/code'

# A member, limited, with sous: [status] on the program given, whose turn runs SHELL_RUN.
shell_case() {
  local program=$1
  new_world
  local cmd=${SHELL_RUN//OUTDIR/$W/out}
  if [ "$program" = codex ]; then codex_agent limited; fi
  workflow limited <<'EOF'
---
team:
  limited:
    sous: [status]
    to: [done]
---
Run sous discard r-none in your shell.
EOF
  "$NODE" -e 'const [cmd]=process.argv.slice(1);console.log(JSON.stringify([{match:"sous discard",run:cmd,calls:[{tool:"handoff",args:{to:"done",message:"Ran it."}}],answer:"Done."}]))' "$cmd" | rules
  call run --wait --json limited; want_code 0 || return 1
  local id; id=$(last_run)
  echo "     the member's agent: $(record "$id" r.agents.limited)"
  [ "$(record "$id" r.agents.limited.program)" = "\"$program\"" ] || { echo "     WANT program $program"; return 1; }
  echo "   the turn's shell ran: $cmd"
  want_file "$W/out/env" "limited $id" || return 1
  want_file "$W/out/code" 2 || return 1
  want_file "$W/out/err" "sous: The member limited may call sous status. sous discard is not one of them." || return 1
  has_note "$id" "The member limited called sous discard, which its sous: line does not allow. It may call sous status." || return 1
}
step "a Claude Code turn's shell (fake claude) has the marker, and its sous discard exits 2 with a note" shell_case claude
step "a Codex turn's shell (fake codex app server) has the marker, and its sous discard exits 2 with a note" shell_case codex

# sous join opens the member's session with the marker. The fake claude logs what it got.
join_case() {
  new_world
  workflow triage <<'EOF'
---
team:
  triager:
    to: [done]
---
Triage the issues.
EOF
  rules <<'EOF'
[{"match":"Triage the issues","calls":[{"tool":"handoff","args":{"to":"person","message":"Which label?"}}],"answer":"Asked."},
 {"match":"^Continue the task\\.$","calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]
EOF
  call run --wait --json triage; want_code 3 || return 1
  local id; id=$(last_run)
  call join "$id" triager; want_code 0 || return 1
  local got; got=$("$NODE" -e 'const l=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(JSON.parse).filter(x=>x.byHand===true);console.log(l.map(x=>`${x.sousMember} ${x.sousRunId}`).join("\n"))' "$W/fake.log")
  echo "     the joined claude got SOUS_MEMBER SOUS_RUN_ID: $got"
  [ "$got" = "triager $id" ] || { echo "     WANT triager $id"; return 1; }
}
step "sous join gives the session it opens SOUS_MEMBER and SOUS_RUN_ID" join_case

step "sous-line.test.ts: a turn's shell and a joined session" \
  cli_test --test-name-pattern "a turn's shell has SOUS_MEMBER|sous join gives the opened session" test/sous-line.test.ts

# Copies each live run's thread and record next to this script, as gate-03/live-<run>/, from the
# worlds the live log names. The notes in messages.jsonl are the refusals.
keep_live_threads() {
  local world run
  rm -rf "$OUT"/live-*
  for world in $(sed -n 's/^ *ℹ world: //p' "$1"); do
    for run in "$world"/home/runs/*/; do
      [ -f "$run/messages.jsonl" ] || continue
      local into; into="$OUT/live-$(basename "$run")"
      mkdir -p "$into"
      cp "$run/messages.jsonl" "$run/run.json" "$into/"
      echo "     kept $into: $(grep -F '"note"' "$into/messages.jsonl")"
    done
  done
}

# The live stories. The command is the one stories.test.ts's header gives, narrowed to 18 and 19.
live() {
  local live_log="$OUT/live.log"
  (cd "$ROOT/packages/cli" && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 \
    ../../node_modules/.bin/tsx --test --test-name-pattern "story 1[89]" test/live/stories.test.ts) > "$live_log" 2>&1
  local code=$?
  keep_live_threads "$live_log"
  grep -E "story 1[89]|^ℹ (tests|pass|fail|skipped)|run [0-9]{8}-[0-9]{6}-[0-9a-f]{4}|haiku|luna|rollout" "$live_log" | head -n 40
  echo "     exit $code; whole output in $live_log"
  local passed; passed=$(sed -n 's/^ℹ pass \([0-9]*\)$/\1/p' "$live_log")
  [ "$code" = 0 ] && [ "${passed:-0}" = 2 ] || { echo "     WANT both stories to pass, got ${passed:-0}"; return 1; }
}
if [ "${SOUS_LIVE:-}" = 1 ]; then
  step "live stories 18 (Claude Code, haiku, low) and 19 (Codex, gpt-6-luna, low)" live
else
  echo "== live stories 18 and 19: skipped, set SOUS_LIVE=1 to run them" | tee -a "$LOG"
fi

if [ "$failed" = 0 ]; then echo "gate 03: all steps passed" | tee -a "$LOG"; else echo "gate 03: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
