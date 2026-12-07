#!/usr/bin/env bash
# Gate 6: on a fake clock, a schedule fires at its minute. The run has the block's inputs and
# hands-off, and its record names the schedule.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-06.sh
# It drives the built sous on the fake programs in a temporary home (world.sh), in Tokyo time, which
# has whole hours. The fake clock is `sous _round --at <time>`. `sous schedule on` stamps `handled`
# from the real clock, so each round's time is worked out from the `handled` it wrote. Then it
# starts a real `sous serve` on $PORT (or a free port) and shows that a schedule whose `handled` was
# moved back fires there, at the round when serve starts and at a round of its 30 s timer. The
# server is stopped by its process id when the script ends. SERVE_BAR sets how many seconds the
# timer's round may take, 35 unless given. Then it runs the tests that cover the gate. Output goes
# to the terminal and to docs/proof/schedules/gate-06/run.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-06"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
WORLD_TZ=Asia/Tokyo
SERVE_PIDS=()
SERVE_PORT=""
# Stops the server this script started: the process in serve.json, the shell that started it, and
# whatever listens on its port.
stop_servers() {
  local p
  [ -n "$SERVE_PORT" ] && SERVE_PIDS+=($(lsof -ti "tcp:$SERVE_PORT" -sTCP:LISTEN 2>/dev/null))
  for p in ${SERVE_PIDS[@]+"${SERVE_PIDS[@]}"}; do kill "$p" 2>/dev/null; done
  SERVE_PIDS=(); SERVE_PORT=""
}
trap 'stop_servers; drop_worlds' EXIT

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

echo "# gate 06, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

FINISH='[{"calls":[{"tool":"handoff","args":{"to":"done","message":"Found none."}}],"answer":"Done."}]'

# A time in Tokyo as YYYY-MM-DD HH:MM, as sous status prints it.
tokyo() { "$NODE" -e 'const d=new Date(+process.argv[1]+9*3600000),p=n=>String(n).padStart(2,"0");console.log(`${d.getUTCFullYear()}-${p(d.getUTCMonth()+1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`)' "$1"; }

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# The scout: every 15 minutes, with on.inputs label bug over the default feature, and hands_off.
scout() {
  workflow scout <<'EOF'
---
place: folder
inputs:
  label: { default: feature }
  team: { default: platform }
on:
  schedule: "*/15 * * * *"
  inputs: { label: bug }
  hands_off: true
team:
  scout:
    to: [done]
---
Look for {{label}} tickets of the {{team}} team.
EOF
}

# 1. At the minute, and not before. The run has the block's inputs and hands-off, and the mark.
case_fires_at_minute() {
  new_world
  scout
  echo "$FINISH" | rules
  local P; P=$(cd "$W/project" && pwd -P)
  call schedule on scout; want_code 0 || return 1
  local h; h=$(handled scout)
  local m; m=$(next_step "$h" $((15 * MINUTE)))
  echo "   handled $(iso "$h"), so the next minute of */15 is $(iso "$m")"

  echo "   a round one minute before it fires nothing"
  round $((m - MINUTE)) || return 1
  want_eq "fired" "$FIRED" "" || return 1
  want_runs || return 1

  echo "   a round at the minute itself fires one run"
  round "$m" || return 1
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id"; return 1; }
  local id=$FIRED
  want_runs "$id" || return 1
  call wait "$id" --timeout 30; want_code 0 || return 1

  echo "   the record"
  want_eq "inputs" "$(record "$id" r.inputs)" '{"label":"bug","team":"platform"}' || return 1
  want_eq "brief" "$(record "$id" r.brief)" '"Look for bug tickets of the platform team."' || return 1
  want_eq "handsOff" "$(record "$id" r.handsOff)" true || return 1
  want_eq "workflow" "$(record "$id" r.workflow.name)" '"scout"' || return 1
  local mark; mark=$("$NODE" -e 'console.log(JSON.stringify({project:process.argv[1],workflow:"scout",minute:process.argv[2]}))' "$P" "$(iso "$m")")
  want_eq "schedule" "$(record "$id" r.schedule)" "$mark" || return 1
  want_eq "the entry's lastRun" "$(entry scout e.lastRun)" "\"$id\"" || return 1
  want_eq "the entry's handled" "$(entry scout e.handled)" "\"$(iso "$m")\"" || return 1

  echo "   sous status names the schedule"
  call status "$id"; want_code 0 || return 1
  want_eq "line 2" "$(printf '%s\n' "$OUT_" | sed -n 2p)" "Started by the schedule of scout at $(tokyo "$m")." || return 1
  call status "$id" --json; want_code 0 || return 1
  want_eq "--json schedule" "$("$NODE" -e 'console.log(JSON.stringify(JSON.parse(process.argv[1]).schedule))' "$OUT_")" "$mark" || return 1

  echo "   the same minute again fires nothing"
  round "$m" || return 1
  want_eq "fired" "$FIRED" "" || return 1
  want_runs "$id" || return 1
}
step "a round one minute before the cron minute fires nothing; at the minute it fires one run with the block's inputs, hands_off and the schedule's mark" case_fires_at_minute

# 2. Hands-off is what the run does, not only a flag: with hands_off the member's question to the
# person finds nobody, and without it the run waits for the person. A block with no inputs gives
# the workflow's defaults.
case_hands_off() {
  new_world
  local flow
  for flow in alone asker; do
    {
      printf -- '---\nplace: folder\ninputs:\n  label: { default: feature }\non:\n  schedule: "0 * * * *"\n'
      [ "$flow" = alone ] && printf '  hands_off: true\n'
      printf 'team:\n  asker:\n    to: [done]\n---\nPick a {{label}} label.\n'
    } | workflow "$flow"
    call schedule on "$flow"; want_code 0 || return 1
  done
  echo '[{"match":"Pick a","calls":[{"tool":"handoff","args":{"to":"person","message":"Which label?"}}],"answer":"Asked."}]' | rules
  local h; h=$(handled alone)
  local m; m=$(next_step "$h" "$HOUR")
  round "$m" || return 1
  [ "$(fired_count)" = 2 ] || { echo "     WANT two ids"; return 1; }
  local a s
  a=$(printf '%s\n' "$FIRED" | while read -r id; do [ "$(record "$id" r.workflow.name)" = '"alone"' ] && echo "$id"; done)
  s=$(printf '%s\n' "$FIRED" | while read -r id; do [ "$(record "$id" r.workflow.name)" = '"asker"' ] && echo "$id"; done)
  echo "   alone (hands_off: true) is $a, asker (no hands_off) is $s"

  want_eq "asker's inputs, the default" "$(record "$s" r.inputs)" '{"label":"feature"}' || return 1
  want_eq "asker's handsOff" "$(record "$s" 'r.handsOff===true')" false || return 1
  call wait "$s" --timeout 30; want_code 3 || return 1
  want_eq "asker's status" "$(record "$s" r.status)" '"waiting"' || return 1

  want_eq "alone's handsOff" "$(record "$a" r.handsOff)" true || return 1
  local i
  for i in $(seq 1 100); do
    S sous log "$a" 2>/dev/null | grep -q "asker -> person, nobody is available" && break
    sleep 0.2
  done
  call log "$a"; want_code 0 || return 1
  printf '%s\n' "$OUT_" | grep -q '^-- asker -> person, nobody is available  ' \
    && echo "     alone's thread: asker -> person, nobody is available" || { echo "     WANT asker -> person, nobody is available in alone's thread"; return 1; }
  call status "$a"; want_code 0 || return 1
  want_eq "alone's status, never waiting" "$(printf '%s\n' "$OUT_" | head -n 1 | awk '{print $2}')" running || return 1
  call stop "$a"; want_code 0 || return 1
  call stop "$s"; want_code 0 || return 1
}
step "hands_off: true makes the fired run hands-off (nobody answers the member's question); with no hands_off and no inputs the run has the defaults and waits for the person" case_hands_off

# serve side helpers.
free_port() { "$NODE" -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }

# move_back <workflow> <ms>: moves the entry's handled back by ms, under the lock sous takes on
# schedule-state.json, the way store.ts takes it, so a round of the running server never reads half
# a write.
move_back() {
  "$NODE" -e '
const fs=require("fs");const [file,name,ms]=process.argv.slice(1);const lock=file.replace(/schedule-state\.json$/,"schedules.lock");const mine=lock+"."+process.pid+".tmp";
const end=Date.now()+20000;
for(;;){fs.writeFileSync(mine,`${process.pid} ${Date.now()} 1`);try{fs.linkSync(mine,lock);break}catch(e){if(e.code!=="EEXIST")throw e;if(Date.now()>end)throw new Error("the lock stayed taken");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,5)}}
fs.rmSync(mine,{force:true});
try{const s=JSON.parse(fs.readFileSync(file,"utf8"));const e=s.schedules.find(x=>x.workflow===name);e.handled=new Date(Date.parse(e.handled)-Number(ms)).toISOString();fs.writeFileSync(file+".tmp",JSON.stringify(s,null,2)+"\n");fs.renameSync(file+".tmp",file);console.log(e.handled)}finally{fs.rmSync(lock,{force:true})}' "$W/sous/schedule-state.json" "$1" "$2"
}

# wait_last_run <workflow> <seconds>: waits until the entry has a lastRun, and prints the seconds it took.
wait_last_run() {
  "$NODE" -e '
const fs=require("fs");const [file,name,limit]=process.argv.slice(1);const t0=Date.now();
const get=()=>{try{return JSON.parse(fs.readFileSync(file,"utf8")).schedules.find(x=>x.workflow===name).lastRun}catch{return undefined}};
(function poll(){const id=get();if(id){console.log(((Date.now()-t0)/1000).toFixed(1));return}if(Date.now()-t0>limit*1000){console.log("none");return}setTimeout(poll,100)})();' "$W/sous/schedule-state.json" "$1" "$2"
}

# want_mark <run> <workflow> <project> <minute> <step>: the run's record names the schedule, with
# the last cron minute that had come when the round ran. That is <minute>, worked out from the real
# clock before serve ran its round, or the next step when the clock passed one in between, which
# the run's createdAt shows.
want_mark() {
  local got; got=$(record "$1" r.schedule)
  local late; late=$("$NODE" -e 'console.log(Math.floor(Date.parse(process.argv[1])/process.argv[2])*process.argv[2])' "$(record "$1" r.createdAt | tr -d '"')" "$5")
  local m
  for m in "$4" "$late"; do
    [ "$got" = "$("$NODE" -e 'console.log(JSON.stringify({project:process.argv[1],workflow:process.argv[2],minute:process.argv[3]}))' "$3" "$2" "$(iso "$m")")" ] \
      && { echo "     $2's run's schedule: $got"; return 0; }
  done
  echo "     WANT $2's run's schedule: project $3, workflow $2, minute $(iso "$4") (or $(iso "$late"))"; echo "     got: $got"; return 1
}

# 3. In a running sous serve. scout's handled moves back an hour before serve starts, so the round
# when serve starts fires it. digest is turned on while serve runs and its handled moved back, so
# a round of the 30 s timer fires it.
case_serve() {
  new_world
  scout
  workflow digest <<'EOF'
---
place: folder
on:
  schedule: "0 * * * *"
  inputs: { day: today }
inputs:
  day: { required: true }
team:
  writer:
    to: [done]
---
Write the digest of {{day}}.
EOF
  echo "$FINISH" | rules
  local P; P=$(cd "$W/project" && pwd -P)
  call schedule on scout; want_code 0 || return 1
  local h; h=$(handled scout)
  local moved; moved=$(move_back scout "$HOUR") || return 1
  local m; m=$(( h / (15 * MINUTE) * (15 * MINUTE) ))
  echo "   scout's handled moved back an hour, to $moved, so the last minute of */15, $(iso "$m"), has come and not been handled"

  local port=${PORT:-$(free_port)}
  SERVE_PORT=$port
  echo "   \$ sous serve --port $port --no-open"
  S sous serve --port "$port" --no-open > "$W/out/serve.out" 2> "$W/out/serve.err" &
  SERVE_PIDS+=("$!")
  disown "$!"
  local took; took=$(wait_last_run scout 20)
  echo "     scout fired after $took s"
  [ "$took" != none ] || { echo "     WANT a run of scout within 20 s of the start"; sed 's/^/     serve: /' "$W/out/serve.out" "$W/out/serve.err"; return 1; }
  local pid; pid=$("$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)' "$W/sous/serve.json")
  SERVE_PIDS+=("$pid")
  sed 's/^/     serve: /' "$W/out/serve.out"
  echo "     serve.json: $(cat "$W/sous/serve.json")"
  local id; id=$(entry scout e.lastRun | tr -d '"')
  want_runs "$id" || return 1
  want_mark "$id" scout "$P" "$m" $((15 * MINUTE)) || return 1
  want_eq "inputs" "$(record "$id" r.inputs)" '{"label":"bug","team":"platform"}' || return 1
  want_eq "handsOff" "$(record "$id" r.handsOff)" true || return 1

  echo "   digest, turned on while serve runs, then its handled moved back an hour"
  call schedule on digest; want_code 0 || return 1
  local hd; hd=$(handled digest)
  moved=$(move_back digest "$HOUR") || return 1
  local md=$(( hd / HOUR * HOUR ))
  echo "     digest's handled is now $moved"
  local bar=${SERVE_BAR:-35}
  took=$(wait_last_run digest 45)
  echo "     digest fired after $took s, the bar is $bar s (30 s from the end of the last round, and the round's own time)"
  [ "$took" != none ] || { echo "     WANT a run of digest within 45 s"; return 1; }
  "$NODE" -e 'process.exit(Number(process.argv[1])<=Number(process.argv[2])?0:1)' "$took" "$bar" || { echo "     WANT at most $bar s"; return 1; }
  local id2; id2=$(entry digest e.lastRun | tr -d '"')
  want_runs "$id" "$id2" || return 1
  want_mark "$id2" digest "$P" "$md" "$HOUR" || return 1
  want_eq "inputs" "$(record "$id2" r.inputs)" '{"day":"today"}' || return 1
  want_eq "handsOff" "$(record "$id2" 'r.handsOff===true')" false || return 1
  call wait "$id" --timeout 30; want_code 0 || return 1
  call wait "$id2" --timeout 30; want_code 0 || return 1

  echo "   stop the server, process $pid"
  stop_servers
  sleep 1
  if lsof -ti "tcp:$port" -sTCP:LISTEN > /dev/null 2>&1; then echo "     WANT nothing on port $port"; return 1; fi
  echo "     nothing listens on port $port"
  [ -s "$W/out/serve.err" ] && { echo "     WANT nothing on serve's stderr"; sed 's/^/     serve: /' "$W/out/serve.err"; return 1; }
  echo "     serve printed nothing on stderr"
}
step "in a running sous serve: a schedule whose handled was moved back fires at the first round, and one moved back while it runs fires at a round of the 30 s timer, each with its mark" case_serve

# 4. The tests that cover the gate.
step "round-fire.test.ts: the fired run's inputs, hands_off and mark, and the minute" \
  cli_test --test-name-pattern "a fired run has the block's inputs|on.overseer|an input named team" test/round-fire.test.ts
step "serve-round.test.ts: the round at start and every gap after" cli_test test/serve-round.test.ts

if [ "$failed" = 0 ]; then echo "gate 06: all steps passed" | tee -a "$LOG"; else echo "gate 06: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
