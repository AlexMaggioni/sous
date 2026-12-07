#!/usr/bin/env bash
# Gate 13: the scout's story passes on the fake programs: a scheduled scout claims two tickets and
# starts two runs, and the next round starts none. It passes once live, on Haiku at low effort, on
# the textkit scout.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-13.sh                # the part on the fake programs
#   SOUS_LIVE=1 bash docs/proof/schedules/gate-13.sh    # and live story 20, on haiku at low effort
# Without SOUS_LIVE=1 it drives the built sous on the fake claude in a temporary home (world.sh), in
# Tokyo time, which has whole hours. The project is a copy of examples/textkit made by
# examples/setup-textkit.sh. The scout's fake turn runs a shell loop, as a model's Bash call would:
# for each ticket whose line says Status: Todo, it changes the line to Status: In progress with sed,
# then calls `sous run ticket --ticket "$(cat <file>)"`. Each ticket run's first turn holds on a
# file that is never made, so the ticket runs still run when the next round comes. The fake clock
# is `sous _round --at <time>`, worked out from the `handled` that `sous schedule on` wrote. Then it
# runs packages/cli/test/scout.test.ts. With SOUS_LIVE=1 it also runs story 20 of
# packages/cli/test/live/stories.test.ts alone, with your own login, which spends tokens on haiku
# at low effort only.
#
# The script stops each ticket run with `sous stop` and checks that no worker of its runs, and no
# process in their groups, is left. A trap on exit kills any that is, failure included. Output
# goes to the terminal and to docs/proof/schedules/gate-13/run.log, and the live story's whole
# output to docs/proof/schedules/gate-13/live.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-13"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
WORLD_TZ=Asia/Tokyo
SETUP="$ROOT/examples/setup-textkit.sh"

# The sous homes whose runs are this script's: the fake worlds', and the live story's.
HOMES=()

# ours: the live processes of this script's runs, as "pid pgid command". A run's worker counts when
# its command line is the built cli's `_worker <id>`. A process in a worker's group counts when that
# worker is ours and alive, or when its own command line is the cli, a fake, or claude.
ours() {
  ps -A -o pid=,pgid=,command= | "$NODE" -e '
const fs=require("fs"),path=require("path");const [cli,fakes,...homes]=process.argv.slice(1);
const runs=[];for(const h of homes){const d=path.join(h,"runs");let ids=[];try{ids=fs.readdirSync(d)}catch{continue}
for(const id of ids){try{const r=JSON.parse(fs.readFileSync(path.join(d,id,"run.json"),"utf8"));runs.push({id,pid:r.pid})}catch{}}}
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
const ps=s.split("\n").map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([,pid,pgid,cmd])=>({pid:+pid,pgid:+pgid,cmd}));
const workers=new Set(ps.filter(p=>runs.some(r=>p.cmd.endsWith(cli+" _worker "+r.id))).map(p=>p.pid));
const groups=new Set(runs.map(r=>r.pid).filter(Boolean));
for(const p of ps){
  if(workers.has(p.pid)||workers.has(p.pgid)){console.log(p.pid+" "+p.pgid+" "+p.cmd);continue}
  if(groups.has(p.pgid)&&(p.cmd.includes(cli)||p.cmd.includes(fakes)||/claude/.test(p.cmd)))console.log(p.pid+" "+p.pgid+" "+p.cmd)}})' \
    "$CLI" "$ROOT/test/fakes/" ${HOMES[@]+"${HOMES[@]}"}
}

# Kills every process of ours, then waits up to 5 s until none is left.
kill_ours() {
  local line i
  for i in $(seq 1 50); do
    line=$(ours)
    [ -z "$line" ] && return 0
    printf '%s\n' "$line" | while read -r pid pgid cmd; do kill -KILL "$pid" 2>/dev/null; done
    sleep 0.1
  done
  return 1
}
trap 'kill_ours; drop_worlds' EXIT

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

echo "# gate 13, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ), SOUS_LIVE=${SOUS_LIVE:-unset}" | tee -a "$LOG"

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# The ids of the runs of a workflow in the world's home, one per line.
runs_of() { local id; for id in $(runs_in_home); do [ "$(record "$id" 'r.workflow?.name')" = "\"$1\"" ] && echo "$id"; done; }

# A ticket's text as the shell's "$(cat <file>)" gives it, as JSON: the file without its last
# newlines.
as_cat() { "$NODE" -e 'console.log(JSON.stringify(require("fs").readFileSync(process.argv[1],"utf8").replace(/\n+$/,"")))' "$1"; }

# The line of a ticket file that starts with Status:.
status_line() { grep '^Status: ' "$W/project/tickets/$1"; }

# The scout's fake turn. The loop is what step 2 of scout.md asks for, file by file. What its sous
# run calls print on stderr goes to out/scout-errors.txt, outside the project. A ticket run's first
# turn holds on a file that is never made, so the ticket runs go on while the scout runs again.
scout_rules() {
  "$NODE" -e '
const errors=process.argv[1];
const loop=["for f in tickets/*.md; do",
"  grep -q \"^Status: Todo$\" \"$f\" || continue",
"  sed -i.bak \"s/^Status: Todo$/Status: In progress/\" \"$f\" && rm \"$f.bak\"",
"  sous run ticket --ticket \"$(cat \"$f\")\" 2>> "+JSON.stringify(errors),
"done"].join("\n");
console.log(JSON.stringify([
 {system:"^You are scout,",run:loop,calls:[{tool:"handoff",args:{to:"done",message:"Started a ticket run for each Todo ticket."}}],answer:"Done."},
 {match:"Implement this ticket",hold:"never-made"}]))' "$W/out/scout-errors.txt" | rules
}

TICKETS=""

# 1. The scheduled scout claims TK-1 and TK-2 and starts a ticket run for each.
case_first_round() {
  new_world
  HOMES+=("$W/sous")
  rm -rf "$W/project"
  "$SETUP" "$W/project" || return 1
  echo "   textkit copied to the world's project with setup-textkit.sh, with ticket.md and scout.md"
  scout_rules
  echo "   the Status lines before the scout:"
  local f; for f in TK-1.md TK-2.md TK-3.md; do echo "     $f: $(status_line "$f")"; done
  local P; P=$(cd "$W/project" && pwd -P)

  call schedule on scout; want_code 0 || return 1
  local h; h=$(handled scout)
  HOUR1=$(next_step "$h" "$HOUR")
  echo "   handled $(iso "$h"), so the next top of the hour is $(iso "$HOUR1"); the round runs a minute after it"
  round $((HOUR1 + MINUTE)) || return 1
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id"; return 1; }
  SCOUT1=$FIRED
  want_eq "the fired run's workflow" "$(record "$SCOUT1" r.workflow.name)" '"scout"' || return 1
  call wait "$SCOUT1" --timeout 45; want_code 0 || return 1

  echo "   the scout's run"
  want_eq "status" "$(record "$SCOUT1" r.status)" '"done"' || return 1
  local mark; mark=$("$NODE" -e 'console.log(JSON.stringify({project:process.argv[1],workflow:"scout",minute:process.argv[2]}))' "$P" "$(iso "$HOUR1")")
  want_eq "schedule" "$(record "$SCOUT1" r.schedule)" "$mark" || return 1
  want_eq "handsOff" "$(record "$SCOUT1" r.handsOff)" true || return 1
  call status "$SCOUT1"; want_code 0 || return 1
  no_refusal_note "$SCOUT1" || return 1
  echo "     the scout's sous run calls printed on stderr: $(cat "$W/out/scout-errors.txt" 2>/dev/null | grep . || echo "nothing")"

  echo "   the ticket runs"
  TICKETS=$(runs_of ticket)
  echo "     ticket runs: $(echo $TICKETS)"
  [ "$(printf '%s\n' "$TICKETS" | grep -c .)" = 2 ] || { echo "     WANT two ticket runs"; return 1; }
  local id got=() want
  for id in $TICKETS; do
    echo "     run $id, status $(record "$id" r.status), inputs.ticket:"
    record "$id" r.inputs.ticket | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).split("\n").map(l=>"       | "+l).join("\n")))'
    got+=("$(record "$id" r.inputs.ticket)")
    record "$id" r.inputs.ticket | grep -q 'Status: In progress' || { echo "     WANT the claimed text, with Status: In progress"; return 1; }
  done
  want=$(printf '%s\n' "$(as_cat "$W/project/tickets/TK-1.md")" "$(as_cat "$W/project/tickets/TK-2.md")" | sort)
  if [ "$(printf '%s\n' "${got[@]}" | sort)" = "$want" ]; then
    echo "     the two runs' tickets are the texts of TK-1.md and TK-2.md as they are now, claimed, one each"
  else
    echo "     WANT the two runs' tickets to be the texts of TK-1.md and TK-2.md, one each"; printf '%s\n' "$want" | sed 's/^/       want: /'; return 1
  fi

  echo "   the Status lines after the scout"
  want_eq "TK-1.md" "$(status_line TK-1.md)" "Status: In progress" || return 1
  want_eq "TK-2.md" "$(status_line TK-2.md)" "Status: In progress" || return 1
  want_eq "TK-3.md" "$(status_line TK-3.md)" "Status: Backlog" || return 1
  echo "     git status in the project:"; (cd "$W/project" && git status --short) | sed 's/^/       /'
}
step "a round after the next top of the hour fires the textkit scout; it claims TK-1 and TK-2, starts one ticket run for each with the claimed text, leaves TK-3 in Backlog, ends done, and its record has schedule" case_first_round

# 2. The next round fires the scout again, and it starts no ticket run. Then the ticket runs stop.
case_next_round() {
  [ -n "$TICKETS" ] || { echo "     step 1 started no ticket run"; return 1; }
  local before; before=$(cd "$W/project" && cat tickets/*.md | shasum)
  echo "   the ticket runs from step 1 still run: $(for id in $TICKETS; do printf '%s ' "$id $(record "$id" r.status)"; done)"
  round $((HOUR1 + HOUR)) || return 1
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id"; return 1; }
  local scout2=$FIRED
  [ "$scout2" != "$SCOUT1" ] || { echo "     WANT a new run"; return 1; }
  want_eq "the fired run's workflow" "$(record "$scout2" r.workflow.name)" '"scout"' || return 1
  call wait "$scout2" --timeout 45; want_code 0 || return 1
  want_eq "status" "$(record "$scout2" r.status)" '"done"' || return 1
  local mark; mark=$("$NODE" -e 'console.log(JSON.stringify({project:process.argv[1],workflow:"scout",minute:process.argv[2]}))' "$(cd "$W/project" && pwd -P)" "$(iso $((HOUR1 + HOUR)))")
  want_eq "schedule" "$(record "$scout2" r.schedule)" "$mark" || return 1
  want_eq "ticket runs after the second scout" "$(echo $(runs_of ticket))" "$(echo $TICKETS)" || return 1
  want_runs "$SCOUT1" "$scout2" $TICKETS || return 1
  want_eq "the tickets' files" "$(cd "$W/project" && cat tickets/*.md | shasum)" "$before" || return 1
  call status; want_code 0 || return 1

  echo "   stop the ticket runs"
  local id
  for id in $TICKETS; do call stop "$id"; want_code 0 || return 1; done
  for id in $TICKETS; do want_eq "$id's status" "$(record "$id" r.status)" '"stopped"' || return 1; done
}
step "the round at the next top of the hour fires the scout again; it ends done and starts no ticket run, and the files stay as they were" case_next_round

# 3. Nothing of the script's runs is left.
case_none_left() {
  local i left
  for i in $(seq 1 50); do left=$(ours); [ -z "$left" ] && break; sleep 0.1; done
  if [ -z "$left" ]; then echo "     no worker of the world's runs, and no process in their groups, is alive"; else echo "     WANT no process left:"; printf '%s\n' "$left" | sed 's/^/       /'; return 1; fi
}
step "after sous stop, no worker or fake of the world's runs is left" case_none_left

# 4. The test that covers the gate.
step "scout.test.ts: the scout on the fakes" cli_test test/scout.test.ts

# Copies each live run's thread and record next to this script, as gate-13/live-<run>/, from the
# world the live log names.
keep_live_threads() {
  local world run
  rm -rf "$OUT"/live-*
  for world in $(sed -n 's/^ *ℹ world: //p' "$1"); do
    HOMES+=("$world/home")
    for run in "$world"/home/runs/*/; do
      [ -f "$run/run.json" ] || continue
      local into; into="$OUT/live-$(basename "$run")"
      mkdir -p "$into"
      cp "$run/run.json" "$into/"
      [ -f "$run/messages.jsonl" ] && cp "$run/messages.jsonl" "$into/"
      echo "     kept $into: $("$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`${r.workflow?.name} ${r.status}${r.schedule?" schedule "+r.schedule.minute:""}`)' "$into/run.json")"
    done
    for f in TK-1.md TK-2.md TK-3.md; do echo "     $f: $(grep '^Status: ' "$world/textkit/tickets/$f")"; done
  done
}

# Live story 20 alone. The command is the one stories.test.ts's header gives, narrowed to story 20.
live() {
  local live_log="$OUT/live.log"
  (cd "$ROOT/packages/cli" && env -u CLAUDECODE -u CLAUDE_CODE_SESSION_ID -u SOUS_MEMBER -u SOUS_RUN_ID SOUS_LIVE=1 \
    ../../node_modules/.bin/tsx --test --test-name-pattern "story 20:" test/live/stories.test.ts) > "$live_log" 2>&1
  local code=$?
  keep_live_threads "$live_log"
  grep -E "story [0-9]+|^ℹ (tests|pass|fail|skipped|duration_ms)|world:|run [0-9]{8}-[0-9]{6}-[0-9a-f]{4}|models:" "$live_log" | head -n 40
  echo "     exit $code; whole output in $live_log"
  local passed failed_; passed=$(sed -n 's/^ℹ pass \([0-9]*\)$/\1/p' "$live_log"); failed_=$(sed -n 's/^ℹ fail \([0-9]*\)$/\1/p' "$live_log")
  [ "$code" = 0 ] && [ "${passed:-0}" = 1 ] && [ "${failed_:-1}" = 0 ] || { echo "     WANT story 20 alone to pass, got pass ${passed:-0}, fail ${failed_:-?}"; return 1; }
}
if [ "${SOUS_LIVE:-}" = 1 ]; then
  step "live story 20: the textkit scout on a schedule, every turn on haiku at low effort" live
  step "after the live story, no worker or program of its runs is left" case_none_left
else
  echo "== live story 20: skipped, set SOUS_LIVE=1 to run it" | tee -a "$LOG"
fi

if [ "$failed" = 0 ]; then echo "gate 13: all steps passed" | tee -a "$LOG"; else echo "gate 13: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
