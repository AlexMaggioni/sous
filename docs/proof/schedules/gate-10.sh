#!/usr/bin/env bash
# Gate 10: the round resumes a run whose worker was killed, and stops trying at the bound.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-10.sh
# It drives the built sous on the fake programs in a temporary home (world.sh). Each run's turn
# holds on a file that is never made, so its worker lives until the script kills it with a real
# signal (SIGKILL, as a crash or `kill -9` does, unless the case says otherwise). Each round is
# `sous _round --at <time>`, on a fake clock that starts at the next whole minute and moves a minute
# or more at a time, so nothing waits for the clock. The script remembers each run it started and
# each worker and fake it saw, and kills them and their process groups at the end of each step and
# in a trap on exit, failure included. A process counts as the script's own only when its command
# line is the built cli's `_worker` or a fake of test/fakes, so a reused process id is never hit.
# A later step checks that none is left. Then it runs the tests that cover the gate. Output goes to
# the terminal and to docs/proof/schedules/gate-10/run.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-10"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0

# The ids of every run this script started, and of every worker and fake program it saw.
SEEN_RUNS=()
SEEN_PIDS=()

# ours: the live processes, as "pid pgid", whose command line is the built cli's _worker or a fake
# of test/fakes, and that are a seen pid, the worker of a seen run, or in the group of either.
ours() {
  ps -A -o pid=,pgid=,command= | "$NODE" -e '
const seen=new Set(process.argv[1].split(" ").filter(Boolean));const runs=process.argv[2].split(" ").filter(Boolean);const [cli,fakes]=process.argv.slice(3);
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
const ps=s.split("\n").map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).map(([,pid,pgid,cmd])=>({pid,pgid,cmd}));
for(const p of ps)if(runs.some(id=>p.cmd.endsWith(cli+" _worker "+id)))seen.add(p.pid);
for(const p of ps){if(!(seen.has(p.pid)||seen.has(p.pgid)))continue;if(!(p.cmd.includes(cli+" _worker ")||p.cmd.includes(fakes)))continue;console.log(p.pid+" "+p.pgid)}})' \
    "${SEEN_PIDS[*]+${SEEN_PIDS[*]}}" "${SEEN_RUNS[*]+${SEEN_RUNS[*]}}" "$CLI" "$ROOT/test/fakes/"
}

# Kills every process of ours, then waits up to 5 s until none is left.
kill_ours() {
  local line i
  for i in $(seq 1 50); do
    line=$(ours)
    [ -z "$line" ] && return 0
    printf '%s\n' "$line" | while read -r pid pgid; do kill -KILL "$pid" 2>/dev/null; done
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
  kill_ours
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

echo "# gate 10, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

# Each turn holds on a file never made, so the worker lives until it is killed.
HELD='[{"match":"^Port the parser\\.$","hold":"never-made","calls":[],"answer":"Working."},{"match":"^Continue the task\\.$","hold":"never-made","calls":[],"answer":"Working."}]'

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# The fake clock's start: the next whole minute after the real clock.
t0() { "$NODE" -e 'console.log((Math.floor(Date.now()/60000)+1)*60000)'; }

alive() { kill -0 "$1" 2>/dev/null; }

# until_true <seconds> <label> <command...>: polls the command every 0.1 s until it succeeds.
until_true() {
  local limit=$1 label=$2; shift 2
  local i
  for i in $(seq 1 $((limit * 10))); do "$@" && return 0; sleep 0.1; done
  echo "     WANT $label within $limit s"; return 1
}

# The run's status as sous status prints it on its first line.
shown() { S sous status "$1" 2>/dev/null | head -n 1 | awk '{print $2}'; }

# The worker's pid in the run's record.
pid_of() { record "$1" r.pid; }

# How many turns the fakes started, and the prompt of turn n.
turns() { cat "$W/fake.log" 2>/dev/null | grep -c .; }
prompt_of() { sed -n "${1}p" "$W/fake.log" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).prompt))'; }
fake_pid_of() { sed -n "${1}p" "$W/fake.log" | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).pid))'; }

# brief_read <run>: the run's message file has a read mark at or past the brief's seq, 1.
brief_read() { [ "$("$NODE" -e 'const ls=require("fs").readFileSync(process.argv[1],"utf8").split("\n").filter(Boolean).map(l=>JSON.parse(l));console.log(ls.some(l=>typeof l.read==="number"&&l.read>=1))' "$W/sous/runs/$1/messages.jsonl" 2>/dev/null)" = true ]; }
turns_are() { [ "$(turns)" = "$1" ]; }

# start_held: starts the held run, waits until its turn started and its program read the brief,
# and sets ID to its id.
ID=""
start_held() {
  local before; before=$(turns)
  call run "Port the parser."; want_code 0 || return 1
  ID=$OUT_
  SEEN_RUNS+=("$ID")
  until_true 20 "the turn to start" turns_are $((before + 1)) || return 1
  until_true 20 "the program to read the brief" brief_read "$ID" || return 1
  SEEN_PIDS+=("$(pid_of "$ID")" "$(fake_pid_of $((before + 1)))")
  echo "     run $ID, worker $(pid_of "$ID"), turn $((before + 1)): $(prompt_of $((before + 1)))"
}

# kill_worker <run> [signal]: kills the run's worker with the signal, SIGKILL unless given, waits
# until it is gone, and sets KILLED to its pid.
KILLED=""
kill_worker() {
  local sig=${2:-KILL}
  KILLED=$(pid_of "$1")
  echo "   \$ kill -$sig $KILLED   (the worker of $1)"
  kill -"$sig" "$KILLED" || { echo "     WANT the signal to reach $KILLED"; return 1; }
  until_true 10 "worker $KILLED to end" eval '! alive '"$KILLED" || return 1
  echo "     worker $KILLED is gone"
}

# resumed_to <run> <old pid> <turn>: the run has a new live worker that continues the task in turn
# number <turn>.
resumed_to() {
  local pid; pid=$(pid_of "$1")
  SEEN_PIDS+=("$pid")
  [ "$pid" != "$2" ] && alive "$pid" && echo "     new worker $pid lives" || { echo "     WANT a new live worker, got pid $pid"; return 1; }
  want_eq "status" "$(shown "$1")" running || return 1
  until_true 20 "turn $3 to start" turns_are "$3" || return 1
  SEEN_PIDS+=("$(fake_pid_of "$3")")
  want_eq "turn $3" "$(prompt_of "$3")" "Continue the task." || return 1
}

resumed_note() { echo "The run's worker stopped, so sous resumed the run ($1 of 3)."; }
stop_note() { echo "sous resumed this run 3 times after its worker stopped, and stops trying. Run sous resume $1 to try again."; }

# The run's last note, and the count of a note in its thread.
last_note() { notes "$1" | tail -n 1; }
note_count() { notes "$1" | grep -cxF -- "$2"; }

# A value of the world's recovery.json, by a JS expression on d.
rec() { "$NODE" -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify(eval(process.argv[2])))' "$W/sous/recovery.json" "$1"; }

# 1. Killed three times, resumed three times a minute apart, then the stop note once, nothing more
# from later rounds, and sous resume by hand still works.
case_bound() {
  new_world
  echo "$HELD" | rules
  local T0; T0=$(t0)
  start_held || return 1
  local id=$ID

  echo "   a round at $(iso "$T0") sees the run running"
  round "$T0" || return 1
  want_eq "ids printed" "$FIRED" "" || return 1
  want_eq "recovery.json seen" "$(rec d.seen)" "[\"$id\"]" || return 1

  local count at=$T0
  for count in 1 2 3; do
    echo "   kill number $count"
    kill_worker "$id" || return 1
    local old=$KILLED
    want_eq "status" "$(shown "$id")" interrupted || return 1
    if [ "$count" = 2 ]; then
      echo "   a round 30 s after the last resume resumes nothing"
      round $((at + 30000)) || return 1
      want_eq "status" "$(shown "$id")" interrupted || return 1
      want_eq "the worker in the record" "$(pid_of "$id")" "$old" || return 1
      want_eq "last note" "$(last_note "$id")" "$(resumed_note 1)" || return 1
    fi
    at=$((at + MINUTE))
    echo "   a round at $(iso "$at") resumes it"
    round "$at" || return 1
    want_eq "ids printed" "$FIRED" "" || return 1
    resumed_to "$id" "$old" $((count + 1)) || return 1
    want_eq "last note" "$(last_note "$id")" "$(resumed_note "$count")" || return 1
    want_eq "recovery.json resumes" "$(rec "d.resumes[\"$id\"]")" "{\"count\":$count,\"last\":\"$(iso "$at")\"}" || return 1
  done

  echo "   kill number 4, after the third resume"
  kill_worker "$id" || return 1
  local last=$KILLED
  at=$((at + MINUTE))
  echo "   a round at $(iso "$at") stops trying"
  round "$at" || return 1
  want_eq "status" "$(shown "$id")" interrupted || return 1
  want_eq "the worker in the record, no new one" "$(pid_of "$id")" "$last" || return 1
  want_eq "last note" "$(last_note "$id")" "$(stop_note "$id")" || return 1
  want_eq "stop notes" "$(note_count "$id" "$(stop_note "$id")")" 1 || return 1
  want_eq "recovery.json seen" "$(rec d.seen)" "[]" || return 1
  echo "     the thread's notes:"; notes "$id" | sed 's/^/       /'

  local before; before=$(notes "$id")
  local later
  for later in $((at + MINUTE)) $((at + 10 * MINUTE)) $((at + 60 * MINUTE)); do
    echo "   a later round at $(iso "$later") adds nothing"
    round "$later" || return 1
    want_eq "notes unchanged" "$([ "$(notes "$id")" = "$before" ] && echo yes || echo no)" yes || return 1
    want_eq "status" "$(shown "$id")" interrupted || return 1
    want_eq "the worker in the record" "$(pid_of "$id")" "$last" || return 1
    want_eq "turns" "$(turns)" 4 || return 1
  done
  want_eq "stop notes" "$(note_count "$id" "$(stop_note "$id")")" 1 || return 1
  at=$((at + 60 * MINUTE))

  echo "   sous resume by hand starts the run again"
  call resume "$id"; want_code 0 || return 1
  resumed_to "$id" "$last" 5 || return 1
  want_eq "recovery.json count, left as it was" "$(rec "d.resumes[\"$id\"].count")" 3 || return 1
  at=$((at + MINUTE))
  round "$at" || return 1
  want_eq "recovery.json seen, the run is back" "$(rec d.seen)" "[\"$id\"]" || return 1
  want_eq "last note, no new one" "$(last_note "$id")" "$(stop_note "$id")" || return 1
  call log "$id"; want_code 0 || return 1
  call stop "$id"; want_code 0 || return 1
}
step "a run whose worker is killed resumes at the next round a minute on, three times with (1 of 3) to (3 of 3); after the fourth kill the stop note comes once, later rounds add nothing, and sous resume by hand starts it again" case_bound

# 2. A run that sous stop ended never resumes: one stopped while its worker ran, and one stopped
# after its worker was killed.
case_stopped() {
  new_world
  echo "$HELD" | rules
  local T0; T0=$(t0)
  start_held || return 1
  local a=$ID
  start_held || return 1
  local b=$ID
  echo "   a round at $(iso "$T0") sees both running"
  round "$T0" || return 1
  want_eq "recovery.json seen" "$(rec d.seen)" "$(printf '%s\n' "$a" "$b" | sort | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(s.split("\n").filter(Boolean))))')" || return 1

  echo "   run $a: sous stop while its worker runs"
  local pa; pa=$(pid_of "$a")
  call stop "$a"; want_code 0 || return 1
  until_true 10 "worker $pa to end" eval '! alive '"$pa" || return 1
  want_eq "status" "$(shown "$a")" stopped || return 1

  echo "   run $b: its worker is killed, then sous stop"
  kill_worker "$b" || return 1
  want_eq "status" "$(shown "$b")" interrupted || return 1
  call stop "$b"; want_code 0 || return 1
  want_eq "status" "$(shown "$b")" stopped || return 1

  local m id
  for m in 1 2 5 60; do
    echo "   a round at $(iso $((T0 + m * MINUTE)))"
    round $((T0 + m * MINUTE)) || return 1
    for id in "$a" "$b"; do
      want_eq "run $id status" "$(shown "$id")" stopped || return 1
      want_eq "run $id notes that say resumed" "$(notes "$id" | grep -c resumed)" 0 || return 1
    done
    want_eq "turns" "$(turns)" 2 || return 1
  done
  want_eq "recovery.json" "$(rec d)" '{"seen":[],"resumes":{}}' || return 1
  call status "$b"; want_code 0 || return 1
}
step "a run that sous stop ended never resumes by itself: one stopped while its worker ran, one stopped after its worker was killed" case_stopped

# 3. Other signals. SIGHUP kills the worker, and the round resumes the run. SIGTERM is how sous stop
# ends a worker, so the worker writes the run as stopped, and the round leaves it, as case 2 shows
# for sous stop.
case_signals() {
  new_world
  echo "$HELD" | rules
  local T0; T0=$(t0)
  start_held || return 1
  local h=$ID
  start_held || return 1
  local t=$ID
  round "$T0" || return 1
  kill_worker "$h" HUP || return 1
  local old=$KILLED
  want_eq "run $h status" "$(shown "$h")" interrupted || return 1
  kill_worker "$t" TERM || return 1
  want_eq "run $t status" "$(shown "$t")" stopped || return 1
  call status "$t"; want_code 0 || return 1
  round $((T0 + MINUTE)) || return 1
  resumed_to "$h" "$old" 3 || return 1
  want_eq "run $h last note" "$(last_note "$h")" "$(resumed_note 1)" || return 1
  want_eq "run $t status" "$(shown "$t")" stopped || return 1
  want_eq "run $t notes that say resumed" "$(notes "$t" | grep -c resumed)" 0 || return 1
  call stop "$h"; want_code 0 || return 1
}
step "a worker killed with SIGHUP resumes too; one that gets SIGTERM, the signal of sous stop, writes the run as stopped and stays so" case_signals

# 4. Nothing is left running.
case_none_left() {
  kill_ours || { echo "     WANT no process left, got:"; ours | sed 's/^/       /'; return 1; }
  echo "     the script saw ${#SEEN_PIDS[@]} worker and fake process ids, and none of them runs"
}
step "no worker or fake program of this script is left running" case_none_left

# 5. The tests that cover the gate.
step "round-recover.test.ts: recovery end to end through sous _round" cli_test test/round-recover.test.ts
step "recovery.test.ts and recovery-errors.test.ts: the rules of recovery.json, the bound and the gap" cli_test test/recovery.test.ts test/recovery-errors.test.ts

if [ "$failed" = 0 ]; then echo "gate 10: all steps passed" | tee -a "$LOG"; else echo "gate 10: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
