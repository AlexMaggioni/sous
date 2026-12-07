#!/usr/bin/env bash
# Gate 5: a schedule fires nothing until it is on. `on`, `off` and the list work, with `--json`. An
# edit to the `on:` block holds it until the next turn-on.
#
# This script proves on, off and the list with and without --json, the state file, the awake
# notice, the hold after an edit and its end at the next turn-on, and the firing: a round on a fake
# clock, `sous _round --at <time>`, a day ahead, starts no run of a workflow never turned on or
# turned off, and one of a workflow turned on (case_fires_nothing_until_on). A held schedule fires
# nothing at a round hours after the edit, and after the next turn-on it fires at its next minute
# (case_hold_fires_nothing).
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-05.sh
# It drives the built sous in a temporary home (world.sh), then runs the tests that cover the gate.
# `sous schedule on` reads the real clock, so the script compares each time to the clock: `since`
# to the times around the call, `handled` to the start of the minute of `since`, and "next" to the
# next matching minute after the call. Nothing waits. Output goes to the terminal and to
# docs/proof/schedules/gate-05/run.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-05"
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

echo "# gate 05, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

NOTICE="Nothing fires schedules now. Run sous serve, or sous service install to start it at each login."
FINISH='[{"calls":[{"tool":"handoff","args":{"to":"done","message":"Finished."}}],"answer":"Done."}]'

# Helpers for node, run in the world's environment so local time is the one sous reads.
#   local(d): a time as YYYY-MM-DD HH:MM in local time, as the list prints it.
#   nextAt(minute, ms): the first local minute after ms whose minute of the hour is `minute`.
#   hash(on): the SHA-256 of the block as sous keeps it, with the keys sorted, worked out here.
#   state(): schedule-state.json, or null when it is missing.
#   out: the last call's stdout as JSON, or null.
PRE='const fs=require("fs"),crypto=require("crypto");
const pad=n=>String(n).padStart(2,"0");
const local=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const nextAt=(m,ms)=>{let d=new Date(Math.floor(ms/60000)*60000);do d=new Date(d.getTime()+60000);while(d.getMinutes()!==m);return d;};
const sort=v=>Array.isArray(v)?v.map(sort):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sort(v[k])])):v;
const hash=on=>crypto.createHash("sha256").update(JSON.stringify(sort(on))).digest("hex");
const state=()=>{try{return JSON.parse(fs.readFileSync(process.env.SOUS_HOME+"/schedule-state.json","utf8"))}catch(e){if(e.code==="ENOENT")return null;throw e}};
let out=null;try{out=JSON.parse(process.env.OUT_JSON)}catch{}
const A=process.argv.slice(1);'

# js <code> [args...]: prints the value of the code's last expression, with PRE's helpers and A as
# its args.
js() { local e=$1; shift; S env OUT_JSON="$OUT_" EXPR="$e" "$NODE" -e "$PRE;console.log(eval(process.env.EXPR))" "$@"; }

# truth <label> <expression> [args...]: the expression is true; prints the label either way.
truth() {
  local label=$1; shift
  local got; got=$(js "$@")
  if [ "$got" = true ]; then echo "     $label"; else echo "     WANT $label"; echo "     ($1 gave $got)"; return 1; fi
}

now_ms() { "$NODE" -e 'console.log(Date.now())'; }

# want_out <text>...: the last call's stdout is exactly one of these texts.
want_out() {
  local t; for t in "$@"; do [ "$OUT_" = "$t" ] && { echo "     stdout as wanted"; return 0; }; done
  echo "     WANT stdout:"; printf '%s\n' "$1" | sed 's/^/       /'
  [ $# -gt 1 ] && [ "$1" != "$2" ] && { echo "     or:"; printf '%s\n' "$2" | sed 's/^/       /'; }
  echo "     got:"; printf '%s\n' "$OUT_" | sed 's/^/       /'
  return 1
}

# The state file's bytes, to tell that a call left it as it was.
snap() { cat "$W/sous/schedule-state.json" 2>/dev/null || echo "(no file)"; }
same_file() { if [ "$(snap)" = "$1" ]; then echo "     schedule-state.json is as it was"; else echo "     WANT schedule-state.json unchanged"; return 1; fi; }

# The workflow tri, hourly, with on.inputs label: bug, in the project.
tri() {
  workflow tri <<'EOF'
---
inputs:
  label: { default: bug }
on:
  schedule: "0 * * * *"
  inputs: { label: bug }
team:
  triager:
    to: [done]
---
Find the {{label}} tickets.
EOF
}
TRI_ON='{"schedule":"0 * * * *","inputs":{"label":"bug"},"handsOff":false}'

# 1. With nothing to list.
case_empty() {
  new_world
  call schedule; want_code 0 || return 1
  want_out "No schedules." || return 1
  call schedule --json; want_code 0 || return 1
  truth 'the list --json is {"awake":null,"schedules":[]}' 'JSON.stringify(out)===`{"awake":null,"schedules":[]}`' || return 1
  [ ! -e "$W/sous/schedule-state.json" ] && echo "     no schedule-state.json" || return 1
}
step "the list with no workflow with a block: No schedules., and --json gives awake null and no schedule" case_empty

# 2. on, the state file, on again, the list, off, and on after off, with and without --json.
case_on_off() {
  new_world
  tri
  local P="$W/project" F="$W/project/.sous/workflows/tri.md"
  mkdir -p "$W/sous/workflows"
  printf -- '---\non:\n  schedule: "0 9 * * *"\nteam:\n  digest:\n    to: [done]\n---\nWrite the digest.\n' > "$W/sous/workflows/digest.md"
  workflow plain <<'EOF'
---
team:
  helper:
    to: [done]
---
Help.
EOF
  echo "   before on: the project's tri and the home's digest show as off, plain (no block) does not show"
  call schedule; want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: off.
digest in $P, 0 9 * * *: off." || return 1
  call schedule --json; want_code 0 || return 1
  truth "--json: awake null, tri and digest off, each with its file and cron, no next" \
    'JSON.stringify(out)===JSON.stringify({awake:null,schedules:[{project:A[0],workflow:"tri",file:A[1],cron:"0 * * * *",state:"off"},{project:A[0],workflow:"digest",file:A[2],cron:"0 9 * * *",state:"off"}]})' \
    "$P" "$F" "$W/sous/workflows/digest.md" || return 1
  [ ! -e "$W/sous/schedule-state.json" ] && echo "     the list wrote no schedule-state.json" || return 1

  echo "   sous schedule on tri"
  local t0 t1; t0=$(now_ms); call schedule on tri; t1=$(now_ms)
  want_code 0 || return 1
  [ -z "$ERR_" ] || { echo "     WANT no stderr"; return 1; }
  local since; since=$(js 'state().schedules[0].since')
  want_out "The schedule of tri is on in $P. It runs next at $(js 'local(nextAt(0,Date.parse(A[0])))' "$since").
$NOTICE" || return 1
  echo "   the state file"
  sed 's/^/     /' "$W/sous/schedule-state.json"
  truth "schedule-state.json holds one entry with exactly project, workflow, on, hash, since and handled" \
    'JSON.stringify(Object.keys(state()))===`["schedules"]`&&state().schedules.length===1&&JSON.stringify(Object.keys(state().schedules[0]).sort())===`["handled","hash","on","project","since","workflow"]`' || return 1
  truth "project is the absolute folder, workflow the name, on true" \
    'const e=state().schedules[0];e.project===A[0]&&e.workflow==="tri"&&e.on===true' "$P" || return 1
  truth "hash is the SHA-256 of $TRI_ON with the keys sorted" 'state().schedules[0].hash===hash(JSON.parse(A[0]))' "$TRI_ON" || return 1
  truth "since is an ISO time in UTC between the start and the end of the call" \
    'const s=state().schedules[0].since;/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s)&&Date.parse(s)>=+A[0]&&Date.parse(s)<=+A[1]' "$t0" "$t1" || return 1
  truth "handled is the start of the minute of since" \
    'const e=state().schedules[0];e.handled===new Date(Math.floor(Date.parse(e.since)/60000)*60000).toISOString()' || return 1

  echo "   on again with the same block changes nothing"
  local before; before=$(snap)
  call schedule on tri; want_code 0 || return 1
  same_file "$before" || return 1

  echo "   on --json prints the entry as the list shows it, with no awake and no notice"
  t0=$(now_ms); call schedule on tri --json; t1=$(now_ms)
  want_code 0 || return 1
  [ -z "$ERR_" ] || { echo "     WANT no stderr"; return 1; }
  truth "on --json: project, workflow, file, cron, state on and next, the next hour" \
    'const n=[+A[2],+A[3]].map(ms=>nextAt(0,ms).toISOString());JSON.stringify(Object.keys(out))===`["project","workflow","file","cron","state","next"]`&&out.project===A[0]&&out.workflow==="tri"&&out.file===A[1]&&out.cron==="0 * * * *"&&out.state==="on"&&n.includes(out.next)' \
    "$P" "$F" "$t0" "$t1" || return 1
  same_file "$before" || return 1

  echo "   the list, on"
  t0=$(now_ms); call schedule; t1=$(now_ms)
  want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t0").
digest in $P, 0 9 * * *: off.
$NOTICE" "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t1").
digest in $P, 0 9 * * *: off.
$NOTICE" || return 1
  t0=$(now_ms); call schedule --json; t1=$(now_ms)
  want_code 0 || return 1
  truth "list --json: awake null, tri on with next, digest off" \
    'const n=[+A[1],+A[2]].map(ms=>nextAt(0,ms).toISOString());out.awake===null&&out.schedules.length===2&&out.schedules[0].state==="on"&&n.includes(out.schedules[0].next)&&out.schedules[0].project===A[0]&&out.schedules[1].state==="off"&&!("next" in out.schedules[1])' \
    "$P" "$t0" "$t1" || return 1
  same_file "$before" || return 1

  echo "   sous schedule off tri"
  local old; old=$(js 'JSON.stringify(state().schedules[0])')
  call schedule off tri; want_code 0 || return 1
  want_out "The schedule of tri is off in $P." || return 1
  truth "off sets on to false and keeps project, workflow, hash, since and handled" \
    'const e=state().schedules[0],o=JSON.parse(A[0]);e.on===false&&JSON.stringify({...o,on:false})===JSON.stringify(e)' "$old" || return 1
  call schedule; want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: off.
digest in $P, 0 9 * * *: off." || return 1
  echo "   off again, and off --json, change nothing"
  before=$(snap)
  call schedule off tri; want_code 0 || return 1
  want_out "The schedule of tri is off in $P." || return 1
  call schedule off tri --json; want_code 0 || return 1
  truth "off --json: project, workflow, file, cron and state off, no next" \
    'JSON.stringify(out)===JSON.stringify({project:A[0],workflow:"tri",file:A[1],cron:"0 * * * *",state:"off"})' "$P" "$F" || return 1
  same_file "$before" || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: tri off, with no next" 'out.schedules[0].state==="off"&&!("next" in out.schedules[0])' || return 1

  echo "   off of a workflow with no entry says the same and writes nothing"
  call schedule off digest; want_code 0 || return 1
  want_out "The schedule of digest is off in $P." || return 1
  same_file "$before" || return 1

  echo "   on after off, with the same block: on again, with a new since and handled"
  local since1=$since
  t0=$(now_ms); call schedule on tri; t1=$(now_ms)
  want_code 0 || return 1
  truth "on is true, the hash the same, since new and between the times of the call, handled its minute" \
    'const e=state().schedules[0];e.on===true&&e.hash===hash(JSON.parse(A[3]))&&e.since!==A[0]&&Date.parse(e.since)>=+A[1]&&Date.parse(e.since)<=+A[2]&&e.handled===new Date(Math.floor(Date.parse(e.since)/60000)*60000).toISOString()' \
    "$since1" "$t0" "$t1" "$TRI_ON" || return 1
}
step "on, the state file, on again, the list, off and on after off, each with and without --json" case_on_off

# 3. The awake notice: none when a fresh beat is in serve.json, else under on and the list.
case_awake() {
  new_world
  tri
  local P="$W/project"
  beat() { js 'fs.writeFileSync(process.env.SOUS_HOME+"/serve.json",JSON.stringify({pid:4242,url:"http://127.0.0.1:4318",beat:new Date(Date.now()-A[0]*1000).toISOString()}))' "$1" > /dev/null; echo "   serve.json, beat $1 seconds ago"; }
  notice_last() { if [ "$(printf '%s\n' "$OUT_" | tail -n 1)" = "$NOTICE" ]; then echo "     the notice is the last line"; else echo "     WANT the notice as the last line"; return 1; fi; }
  no_notice() { if printf '%s\n' "$OUT_$ERR_" | grep -qF "Nothing fires schedules now"; then echo "     UNWANTED notice"; return 1; else echo "     no notice"; fi; }

  echo "   no serve.json"
  call schedule on tri; want_code 0 || return 1
  notice_last || return 1
  call schedule; want_code 0 || return 1
  notice_last || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: awake null" 'out.awake===null' || return 1
  no_notice || return 1

  beat 100
  call schedule; want_code 0 || return 1
  notice_last || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: awake null" 'out.awake===null' || return 1
  call schedule off tri; call schedule on tri; want_code 0 || return 1
  notice_last || return 1

  beat 0
  local t0 t1; t0=$(now_ms); call schedule; t1=$(now_ms)
  want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t0")." "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t1")." || return 1
  no_notice || return 1
  call schedule --json; want_code 0 || return 1
  truth 'list --json: awake is the beat and the url http://127.0.0.1:4318' \
    'const b=JSON.parse(fs.readFileSync(process.env.SOUS_HOME+"/serve.json","utf8"));JSON.stringify(out.awake)===JSON.stringify({at:b.beat,url:"http://127.0.0.1:4318"})' || return 1
  call schedule off tri; call schedule on tri; want_code 0 || return 1
  case "$OUT_" in *$'\n'*) echo "     WANT one line"; return 1;; "The schedule of tri is on in $P. It runs next at "*) echo "     one line, the on line";; *) return 1;; esac
  no_notice || return 1

  beat 80
  call schedule; want_code 0 || return 1
  no_notice || return 1

  echo "   no serve.json again, and every entry off: no notice under the list"
  rm -f "$W/sous/serve.json"
  call schedule off tri; want_code 0 || return 1
  call schedule; want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: off." || return 1
  no_notice || return 1
}
step "the awake notice: under on and the list with no serve.json or a beat 100 s old; none with a beat 0 or 80 s old, under --json, or with every entry off" case_awake

# 4. The hold after an edit of the block, what does not hold, and the end of the hold at the next
# turn-on. The run of the entry's lastRun is a real run on the fakes; the round does not exist yet,
# so lastRun and one skip are written into schedule-state.json by hand, as the round will write
# them.
case_hold() {
  new_world
  tri
  local P="$W/project" F="$W/project/.sous/workflows/tri.md"
  echo "$FINISH" | rules
  call run --wait --json tri; want_code 0 || return 1
  local RUN; RUN=$(last_run)
  call schedule on tri; want_code 0 || return 1
  js 'const s=state();s.schedules[0].lastRun=A[0];s.schedules[0].skips=[{at:"2026-12-06T16:00:12.000Z",minute:"2026-12-06T16:00:00.000Z",reason:"Its last run 20261206-150000-ab12 is running."}];fs.writeFileSync(process.env.SOUS_HOME+"/schedule-state.json",JSON.stringify(s,null,2)+"\n")' "$RUN" > /dev/null
  echo "   by hand: lastRun $RUN, and one skip of 2026-12-06T16:00:00.000Z"
  local SKIP_AT; SKIP_AT=$(js 'local(new Date("2026-12-06T16:00:00.000Z"))')
  local hash1; hash1=$(js 'state().schedules[0].hash')
  local REASON="The on: block of tri changed since it was turned on. Run sous schedule on tri in $P to accept it."

  local t0 t1; t0=$(now_ms); call schedule; t1=$(now_ms)
  want_code 0 || return 1
  want_out "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t0"). Its last run $RUN is done. Skipped $SKIP_AT: Its last run 20261206-150000-ab12 is running.
$NOTICE" "tri in $P, 0 * * * *: on, next at $(js 'local(nextAt(0,+A[0]))' "$t1"). Its last run $RUN is done. Skipped $SKIP_AT: Its last run 20261206-150000-ab12 is running.
$NOTICE" || return 1

  echo "   a comment and a new spacing in the block: not a hold, and on changes nothing"
  local stored; stored=$(snap)
  cat > "$F" <<'EOF'
---
inputs:
  label: { default: bug }
on:
  # Each hour.
  schedule:   "0 * * * *"
  inputs:
    label: "bug"
  hands_off: false
team:
  triager:
    to: [done]
---
Find the {{label}} tickets.
EOF
  call schedule --json; want_code 0 || return 1
  truth "list --json: tri is on" 'out.schedules[0].state==="on"' || return 1
  call schedule on tri; want_code 0 || return 1
  same_file "$stored" || return 1

  echo "   a problem elsewhere in the file, with the block as it was: not a hold"
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("\nteam:\n","\nsous: [dance]\nteam:\n"))' "$F"
  grep -q '^sous: \[dance\]$' "$F" || return 1
  call check tri; want_code 1 || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: tri is on, not held" 'out.schedules[0].state==="on"&&!("held" in out.schedules[0])' || return 1
  tri

  echo "   the block's cron line changes to 30 * * * *: held"
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(`schedule: "0 * * * *"`,`schedule: "30 * * * *"`))' "$F"
  grep -q 'schedule: "30 \* \* \* \*"' "$F" || return 1
  call schedule; want_code 0 || return 1
  want_out "tri in $P, 30 * * * *: held. Its last run $RUN is done. $REASON
$NOTICE" || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: state held, held is the reason, the new cron line, no next, the last run and skip" \
    'const r=out.schedules[0];r.state==="held"&&r.held===A[0]&&r.cron==="30 * * * *"&&!("next" in r)&&r.lastRun.id===A[1]&&r.lastRun.status==="done"&&r.lastSkip.minute==="2026-12-06T16:00:00.000Z"' "$REASON" "$RUN" || return 1
  same_file "$stored" || return 1

  echo "   the block's inputs change: held"
  tri
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(`inputs: { label: bug }`,`inputs: { label: feature }`))' "$F"
  call schedule --json; want_code 0 || return 1
  truth "list --json: held, cron 0 * * * *" 'out.schedules[0].state==="held"&&out.schedules[0].held===A[0]&&out.schedules[0].cron==="0 * * * *"' "$REASON" || return 1

  echo "   hands_off: true added: held"
  tri
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(`inputs: { label: bug }`,`inputs: { label: bug }\n  hands_off: true`))' "$F"
  call schedule --json; want_code 0 || return 1
  truth "list --json: held" 'out.schedules[0].state==="held"&&out.schedules[0].held===A[0]' "$REASON" || return 1

  echo "   the block removed: held, with no cron line"
  printf -- '---\ninputs:\n  label: { default: bug }\nteam:\n  triager:\n    to: [done]\n---\nFind the {{label}} tickets.\n' > "$F"
  call schedule; want_code 0 || return 1
  want_out "tri in $P: held. Its last run $RUN is done. $REASON
$NOTICE" || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json: held, with file and no cron" 'const r=out.schedules[0];r.state==="held"&&r.held===A[0]&&r.file===A[1]&&!("cron" in r)' "$REASON" "$F" || return 1

  echo "   the frontmatter cannot be read: held, with its first problem"
  printf -- '---\non:\n  schedule: * * * * *\nteam:\n  triager:\n    to: [done]\n---\nFind.\n' > "$F"
  call schedule --json; want_code 0 || return 1
  truth "list --json: held, and the reason starts as the design says" \
    'const r=out.schedules[0];r.state==="held"&&r.held.startsWith("The frontmatter of tri cannot be read, so neither can its schedule. The frontmatter is not valid YAML: ")' || return 1

  echo "   the file back as it was: on again, with no turn-on"
  tri
  call schedule --json; want_code 0 || return 1
  truth "list --json: on, no held" 'out.schedules[0].state==="on"&&!("held" in out.schedules[0])' || return 1
  same_file "$stored" || return 1

  echo "   edited again, then off: an entry that is off is never held"
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(`schedule: "0 * * * *"`,`schedule: "30 * * * *"`))' "$F"
  call schedule off tri; want_code 0 || return 1
  call schedule; want_code 0 || return 1
  want_out "tri in $P, 30 * * * *: off. Its last run $RUN is done. Skipped $SKIP_AT: Its last run 20261206-150000-ab12 is running." || return 1
  truth "off kept the first block's hash" 'state().schedules[0].hash===A[0]' "$hash1" || return 1
  # Set on back to true by hand, so the entry is on with the first block's hash, as before the off.
  js 'const s=state();s.schedules[0].on=true;fs.writeFileSync(process.env.SOUS_HOME+"/schedule-state.json",JSON.stringify(s,null,2)+"\n")' > /dev/null
  call schedule --json; want_code 0 || return 1
  truth "held again, before the turn-on" 'out.schedules[0].state==="held"&&out.schedules[0].held===A[0]' "$REASON" || return 1

  echo "   the next turn-on accepts the edit and ends the hold"
  local old; old=$(js 'JSON.stringify(state().schedules[0])')
  t0=$(now_ms); call schedule on tri; t1=$(now_ms)
  want_code 0 || return 1
  local since; since=$(js 'state().schedules[0].since')
  want_out "The schedule of tri is on in $P. It runs next at $(js 'local(nextAt(30,Date.parse(A[0])))' "$since").
$NOTICE" || return 1
  truth "the entry: on, the new block's hash, since from the call, handled its minute, lastRun and skips kept" \
    'const e=state().schedules[0],o=JSON.parse(A[0]);e.on===true&&e.hash!==o.hash&&e.hash===hash({schedule:"30 * * * *",inputs:{label:"bug"},handsOff:false})&&Date.parse(e.since)>=+A[1]&&Date.parse(e.since)<=+A[2]&&e.handled===new Date(Math.floor(Date.parse(e.since)/60000)*60000).toISOString()&&e.lastRun===o.lastRun&&JSON.stringify(e.skips)===JSON.stringify(o.skips)' \
    "$old" "$t0" "$t1" || return 1
  t0=$(now_ms); call schedule; t1=$(now_ms)
  want_code 0 || return 1
  local line="Its last run $RUN is done. Skipped $SKIP_AT: Its last run 20261206-150000-ab12 is running."
  want_out "tri in $P, 30 * * * *: on, next at $(js 'local(nextAt(30,+A[0]))' "$t0"). $line
$NOTICE" "tri in $P, 30 * * * *: on, next at $(js 'local(nextAt(30,+A[0]))' "$t1"). $line
$NOTICE" || return 1
}
step "the hold: an edit of the block's value holds it, a comment or a problem elsewhere does not, and the next turn-on ends it" case_hold

# 5. A project under the person's home shows as ~/... in the list and in the hold's reason.
# The world's project moves under its HOME; a link keeps $W/project, so sous runs in the real folder.
case_home_path() {
  new_world
  mkdir -p "$W/home/code"
  mv "$W/project" "$W/home/code/app" && ln -s "$W/home/code/app" "$W/project"
  tri
  local P="$W/home/code/app"
  call schedule on tri; want_code 0 || return 1
  printf '%s\n' "$OUT_" | head -n 1 | grep -qF "The schedule of tri is on in $P. It runs next at " || { echo "     WANT the folder in full in the on line"; return 1; }
  call schedule; want_code 0 || return 1
  printf '%s\n' "$OUT_" | head -n 1 | grep -qF "tri in ~/code/app, 0 * * * *: on, next at " && echo "     the list shows ~/code/app" || return 1
  "$NODE" -e 'const fs=require("fs");const f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(`schedule: "0 * * * *"`,`schedule: "30 * * * *"`))' "$P/.sous/workflows/tri.md"
  call schedule; want_code 0 || return 1
  want_out "tri in ~/code/app, 30 * * * *: held. The on: block of tri changed since it was turned on. Run sous schedule on tri in ~/code/app to accept it.
$NOTICE" || return 1
  call schedule --json; want_code 0 || return 1
  truth "list --json keeps the absolute project" 'out.schedules[0].project===A[0]' "$P" || return 1
}
step "a project under the home folder shows as ~/code/app in the list and the hold's reason" case_home_path

# 6. Wrong calls and a state file that cannot be read.
case_errors() {
  new_world
  tri
  local P="$W/project"
  workflow plain <<'EOF'
---
team:
  helper:
    to: [done]
---
Help.
EOF
  workflow broken <<'EOF'
---
on:
  schedule: "0 24 * * *"
team:
  helper:
    to: [done]
---
Help.
EOF
  call schedule on .sous/workflows/tri.md
  want_code 2 && want_err "sous: sous schedule on takes a workflow's name, such as triager, not a path." || return 1
  call schedule off a/tri
  want_code 2 && want_err "sous: sous schedule off takes a workflow's name, such as triager, not a path." || return 1
  call schedule on nope
  want_code 2 && want_err "sous: No workflow nope in $P or in $W/sous/workflows." || return 1
  call schedule on plain
  want_code 1 && want_err "sous: plain has no on: block, so it has no schedule." || return 1
  call schedule on broken; want_code 1 || return 1
  want_out "$P/.sous/workflows/broken.md has a problem:
- on.schedule: the hour field has 24, and hours go from 0 to 23." || return 1
  call schedule on broken --json; want_code 1 || return 1
  [ -z "$OUT_" ] && echo "     stdout empty under --json" || return 1
  want_err "sous: $P/.sous/workflows/broken.md has a problem:
- on.schedule: the hour field has 24, and hours go from 0 to 23." || return 1
  [ ! -e "$W/sous/schedule-state.json" ] && echo "     no schedule-state.json written" || return 1
  call schedule start tri
  want_code 2 && want_err "sous: sous schedule takes on <workflow>, off <workflow>, or nothing." || return 1
  call schedule on
  want_code 2 && want_err "sous: sous schedule takes on <workflow>, off <workflow>, or nothing." || return 1

  echo "   a schedule-state.json that does not parse"
  printf '{"schedules": [' > "$W/sous/schedule-state.json"
  local bad; bad=$(snap)
  local args
  for args in "" "on tri" "off tri" "--json"; do
    # shellcheck disable=SC2086
    call schedule $args; want_code 1 || return 1
    case "$ERR_" in "sous: $W/sous/schedule-state.json cannot be read: "*) echo "     names the file";; *) echo "     WANT sous: <home>/schedule-state.json cannot be read: <reason>"; return 1;; esac
  done
  same_file "$bad" || return 1
  echo "   a schedule-state.json of the wrong shape"
  printf '{"schedules": {}}\n' > "$W/sous/schedule-state.json"
  call schedule on tri; want_code 1 || return 1
  want_err "sous: $W/sous/schedule-state.json cannot be read: it must be an object whose schedules key is a list." || return 1
}
step "wrong calls: a path, no such workflow, no block, a file with problems, a wrong word, and a schedule-state.json that cannot be read" case_errors

# 7. A schedule fires nothing until it is on. Each round is `sous _round --at <time>`, a day after
# the real clock, so every hourly minute of the day has come. never has a block and was never
# turned on. offed was turned on, then off. live is turned on after the first round.
case_fires_nothing_until_on() {
  new_world
  echo "$FINISH" | rules
  local name
  for name in never offed live; do
    printf -- '---\nplace: folder\non:\n  schedule: "0 * * * *"\nteam:\n  scout:\n    to: [done]\n---\nLook for tickets.\n' | workflow "$name"
  done
  echo "   never is not turned on; offed is turned on, then off"
  call schedule on offed; want_code 0 || return 1
  call schedule off offed; want_code 0 || return 1
  local day; day=$(( $(now_ms) + 24 * HOUR ))
  echo "   a round a day ahead fires nothing"
  round "$day" || return 1
  [ -z "$FIRED" ] && echo "     no id" || { echo "     WANT no id"; return 1; }
  want_runs || return 1
  truth "schedule-state.json has only offed, off, and no lastRun" 'const s=state().schedules;s.length===1&&s[0].workflow==="offed"&&s[0].on===false&&!("lastRun" in s[0])' || return 1

  echo "   live turned on: a round a day after its turn-on fires one run, of live, with the mark"
  call schedule on live; want_code 0 || return 1
  day=$(( $(handled live) + 24 * HOUR ))
  round "$day" || return 1
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id"; return 1; }
  local id=$FIRED
  want_runs "$id" || return 1
  [ "$(record "$id" r.workflow.name)" = '"live"' ] && [ "$(record "$id" r.schedule.workflow)" = '"live"' ] \
    && echo "     run $id is of live, and its mark names live" || { echo "     WANT a run of live with its mark"; return 1; }
  truth "only live has a lastRun, the run" 'const s=state().schedules;s.find(e=>e.workflow==="live").lastRun===A[0]&&!("lastRun" in s.find(e=>e.workflow==="offed"))&&!s.some(e=>e.workflow==="never")' "$id" || return 1
  call wait "$id" --timeout 30; want_code 0 || return 1
}
step "fires nothing until it is on: a round a day ahead starts no run of a workflow never turned on or turned off, and one of the workflow turned on" case_fires_nothing_until_on

# 8. The hold stops the firing until the next turn-on. In Tokyo time, which has whole hours, so a
# local :30 is a :30 in UTC. tri is turned on at 0 * * * *, then its cron line becomes 30 * * * *.
# A round hours later fires nothing and moves handled to its own minute. After sous schedule on,
# the next :30 fires one run, and none of the minutes that passed while it was held.
case_hold_fires_nothing() {
  local WORLD_TZ=Asia/Tokyo
  new_world
  echo "$FINISH" | rules
  local block='---\nplace: folder\non:\n  schedule: "%s"\nteam:\n  scout:\n    to: [done]\n---\nLook for tickets.\n'
  printf -- "$block" "0 * * * *" | workflow tri
  call schedule on tri; want_code 0 || return 1
  local h; h=$(handled tri)
  printf -- "$block" "30 * * * *" | workflow tri
  echo "   tri's cron line edited to 30 * * * *"
  call schedule; want_code 0 || return 1
  grep -q "^tri in .*, 30 \* \* \* \*: held\. " <<<"$OUT_" && echo "     the list shows it held" || { echo "     WANT the list to show tri held"; return 1; }
  local at=$(( h + 3 * HOUR + 45 * MINUTE ))
  echo "   a round three hours and 45 minutes after the turn-on, with each :00 and :30 of those hours gone by, fires nothing"
  round "$at" || return 1
  [ -z "$FIRED" ] && echo "     no id" || { echo "     WANT no id, got: $FIRED"; return 1; }
  want_runs || return 1
  local floor=$(( at / MINUTE * MINUTE ))
  [ "$(entry tri e.handled)" = "\"$(iso "$floor")\"" ] && echo "     handled moved to the round's minute: $(entry tri e.handled)" \
    || { echo "     WANT handled $(iso "$floor"), got: $(entry tri e.handled)"; return 1; }
  [ "$(entry tri '(e.skips ?? []).length')" = 0 ] && echo "     no skip: the hold is not a skip" || { echo "     WANT no skip"; return 1; }
  [ "$(entry tri e.on)" = true ] && echo "     still on: true" || { echo "     WANT on true"; return 1; }

  echo "   the next turn-on accepts the block"
  call schedule on tri; want_code 0 || return 1
  local h2; h2=$(handled tri)
  local due=$(( $(next_step "$h2" "$HOUR") + 30 * MINUTE ))
  echo "   a round at five past the :30 of the next hour, $(iso "$due"), fires one run, for that :30"
  round $(( due + 5 * MINUTE )) || return 1
  [ "$(fired_count)" = 1 ] || { echo "     WANT one id, got: $FIRED"; return 1; }
  local id=$FIRED
  want_runs "$id" || return 1
  [ "$(record "$id" r.schedule.minute)" = "\"$(iso "$due")\"" ] && echo "     run $id's minute: $(record "$id" r.schedule.minute)" \
    || { echo "     WANT run $id's minute $(iso "$due"), got: $(record "$id" r.schedule.minute)"; return 1; }
  call wait "$id" --timeout 30; want_code 0 || return 1
}
step "the hold fires nothing: a round hours after an edit of the cron line starts no run, and after the next turn-on the next :30 starts one" case_hold_fires_nothing

# 8. The tests that cover the gate.
step "schedule-on-off.test.ts" cli_test test/schedule-on-off.test.ts
step "schedule-list.test.ts" cli_test test/schedule-list.test.ts

step "round-fire.test.ts: never turned on, and turned off, fire nothing" \
  cli_test --test-name-pattern "a schedule never turned on fires nothing|a schedule turned on and then off fires nothing" test/round-fire.test.ts

if [ "$failed" = 0 ]; then echo "gate 05: all steps passed" | tee -a "$LOG"; else echo "gate 05: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
