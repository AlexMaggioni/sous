#!/usr/bin/env bash
# Gate 2: `sous2 run` with no server running starts one, and a second command reuses it. Two runs
# go at once, and a kill of the server stops neither.
#
# The workflow `slow` has a script step that sleeps 20 seconds, then a step of real Claude Code
# (haiku, low effort) that hands off a word. With no server.json and the world's port free, the
# first `sous2 run slow` starts the server; the second `sous2 run slow` finds it, by the same pid
# in server.json and one start in server.log. Both runs are running at once. The server is killed
# while both sleep, with SIGKILL, and the script then reads only the runs' own run.json files,
# with no sous2 command (which would start a server), until both are done with the word. Then
# `sous2 status` starts a new server, with another pid, that lists both runs done. A second pair
# of runs does the same with the plain `kill` (SIGTERM) of the new server.
#
#   bash docs/proof/steps/slice-3/gate-2.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=2
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

cat >"$PROJECT/.sous/workflows/slow.yaml" <<'EOF'
name: slow
inputs:
  word: { required: true }
steps:
  - id: sleep
    run: sleep 20 && echo slept
  - id: answer
    prompt: |
      Call the tool handoff now, with the message {{word}}, and nothing else.
EOF
commit_project slow

port_free() { ! nc -z 127.0.0.1 "$PORT" 2>/dev/null; }

# pair <signal> <word a> <word b>: starts two runs with the server already running or not, kills
# the server while both sleep, and waits for both to end in their own files.
OLD_PID=
pair() {
  local sig=$1 word_a=$2 word_b=$3 a b pid_a pid_b started_at status_a status_b entered_at
  echo
  echo "Two runs, then kill -$sig of the server:"
  started_at=$(cat "$SOUS_HOME/server.log" 2>/dev/null | grep -c "Serving the page")
  # A server already running is reused, so the first command starts one only when none runs.
  local before=1
  if [ -e "$SOUS_HOME/server.json" ] && alive "$(server_field pid)"; then before=0; fi
  start_run slow --word "$word_a" || return 1
  a=$RUN
  pid_a=$(server_pid)
  start_run slow --word "$word_b" || return 1
  b=$RUN
  pid_b=$(server_pid)
  note "run $a started on server $pid_a, run $b on server $pid_b"
  same "the second command reuses the server of the first" "$pid_b" "$pid_a"
  if [ -n "$OLD_PID" ]; then
    if [ "$pid_a" != "$OLD_PID" ]; then ok "it is a new server, $pid_a, not the killed $OLD_PID"; else bad "the server is still $OLD_PID"; fi
  fi
  same "server.log shows $before more start(s), as a server was running or not" "$(grep -c "Serving the page" "$SOUS_HOME/server.log")" "$((started_at + before))"
  same "both runs are running at once, by the server" "$(sous status --json | jq -r --arg a "$a" --arg b "$b" '[.[] | select(.id == $a or .id == $b) | .status] | join(" ")')" "running running"
  local id
  for id in "$a" "$b"; do
    same "run $id is in its script step sleep.1 before the kill" "$(jq -r 'select(.kind=="entered") | .entry' "$SOUS_HOME/runs/$id/events.jsonl" | tr '\n' ' ')" "sleep.1 "
  done

  KILLED_AT=$(node -e 'console.log(new Date().toISOString())')
  note "kill -$sig $pid_a at $KILLED_AT"
  kill "-$sig" "$pid_a"
  for _ in $(seq 1 50); do alive "$pid_a" || break; sleep 0.1; done
  if alive "$pid_a"; then bad "the server $pid_a ended on kill -$sig"; else ok "the server $pid_a ended on kill -$sig"; fi
  check "nothing listens on port $PORT" port_free
  status_a=$(recorded "$a")
  status_b=$(recorded "$b")
  same "right after the kill, both runs are still running in their run.json" "$status_a $status_b" "running running"

  # Only the runs' own files from here, so no command starts a server before both end.
  for _ in $(seq 1 360); do
    status_a=$(recorded "$a")
    status_b=$(recorded "$b")
    [ "$status_a" = running ] || [ "$status_b" = running ] || break
    sleep 1
  done
  check "still no server while the runs went on" port_free
  same "run $a ended done in its run.json" "$status_a" done
  same "run $b ended done in its run.json" "$status_b" done
  same "run $a's result, from its agent step after the kill" "$(jq -r .result "$SOUS_HOME/runs/$a/run.json")" "$word_a"
  same "run $b's result, from its agent step after the kill" "$(jq -r .result "$SOUS_HOME/runs/$b/run.json")" "$word_b"
  for id in "$a" "$b"; do
    entered_at=$(jq -r 'select(.kind=="entered" and .entry=="answer.1") | .at' "$SOUS_HOME/runs/$id/events.jsonl" | head -1)
    if [ -n "$entered_at" ] && [[ "$entered_at" > "$KILLED_AT" ]]; then
      ok "run $id entered its agent step answer.1 at $entered_at, after the kill at $KILLED_AT"
    else
      bad "run $id entered answer.1 at '$entered_at', not after the kill at $KILLED_AT"
    fi
  done
  OLD_PID=$pid_a
  keep_run "$sig-$a" "$a"
  keep_run "$sig-$b" "$b"
}

same "no server.json at the start" "$([ -e "$SOUS_HOME/server.json" ] && echo yes || echo no)" no
check "nothing listens on port $PORT at the start" port_free

KILLED_AT=
pair KILL apple banana
cp "$SOUS_HOME/server.log" "$EVIDENCE/server-after-kill.log"

echo
echo "A new command after the kill:"
sous status >"$WORLD/status.txt"
code=$?
cat "$WORLD/status.txt"
same "sous2 status exits 0" "$code" 0
NEW=$(server_pid)
if [ "$NEW" != "$OLD_PID" ] && alive "$NEW"; then ok "it started a new server, $NEW"; else bad "no new server: $NEW"; fi
same "the new server lists both runs done" "$(sous status --json | jq -r '[.[] | .status] | join(" ")')" "done done"

pair TERM cherry damson
echo
echo "A new command after the second kill:"
sous status
NEW=$(server_pid)
if [ "$NEW" != "$OLD_PID" ] && alive "$NEW"; then ok "it started a new server, $NEW"; else bad "no new server: $NEW"; fi
same "the new server lists the four runs done" "$(sous status --json | jq -r '[.[] | .status] | join(" ")')" "done done done done"
same "server.log shows three starts" "$(grep -c "Serving the page" "$SOUS_HOME/server.log")" 3
cp "$SOUS_HOME/server.log" "$EVIDENCE/server.log"

finish
