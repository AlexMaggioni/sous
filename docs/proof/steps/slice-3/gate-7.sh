#!/usr/bin/env bash
# Gate 7: a run that waits, one that is blocked and one that ends each send one notification.
#
# packages/engine/src/notify.ts sends the notifications from the server, at each look of its
# timer, every 30 seconds. It appends each one as a JSON line to the file SOUS_NOTIFY_LOG names
# when that is set in the server's environment, and otherwise runs `osascript -e 'display
# notification ...'` on macOS, found on the server's PATH.
#
# Part 1, with SOUS_NOTIFY_LOG set when the first command starts the server: five runs, one that
# waits for an approval, one whose real Claude Code step (haiku, low effort) asks a question with
# the tool ask, one whose script step exits 1 (blocked), one whose agent step hands off (done), and
# one whose setup script exits 1 (failed, another way a run ends). Once each run is in its state,
# the script waits for the notification, then for one more look of the server, and counts the lines
# of each run: exactly one, with the status and text notify.ts gives. Then the approval is approved
# and the run is done, which is one more line for that run, its end.
#
# Part 2, with SOUS_NOTIFY_LOG unset and a fake `osascript` first on the server's PATH that writes
# its arguments to a file: the server of part 1 is stopped by its pid, the next command starts a
# new one with that environment, and three new runs (waits, blocked, done) each call osascript
# exactly once, with `display notification "<text>" with title "<title>"`. The runs of part 1 send
# nothing again to the new server.
#
#   bash docs/proof/steps/slice-3/gate-7.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa3/packages/cli2/dist/cli.js"}
GATE=7
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

# One look of the server is 30 seconds, so a notification comes at most 30 seconds after the state.
LOOK=31

cat >"$PROJECT/.sous/workflows/gate.yaml" <<'EOF'
name: gate
steps:
  - id: gate
    approval: |
      Ship it today?
      The second line of the approval.
    to:
      - { step: done, name: ship }
EOF
cat >"$PROJECT/.sous/workflows/question.yaml" <<'EOF'
name: question
steps:
  - id: asker
    prompt: |
      Call the tool ask with exactly this question, and nothing else: Which color should the button be?
EOF
cat >"$PROJECT/.sous/workflows/broken.yaml" <<'EOF'
name: broken
steps:
  - id: tests
    run: echo the tests failed && exit 1
EOF
cat >"$PROJECT/.sous/workflows/finish.yaml" <<'EOF'
name: finish
inputs:
  word: { required: true }
steps:
  - id: answer
    prompt: |
      Call the tool handoff now with this message, and nothing else: All {{word}} tests pass.
EOF
commit_project workflows

# A second project whose setup script fails, for a run that fails.
FAILING=$WORLD/failing
mkdir -p "$FAILING/.sous/workflows" "$FAILING/.sous/scripts"
cp "$PROJECT/.sous/workflows/broken.yaml" "$FAILING/.sous/workflows/broken.yaml"
printf '#!/bin/sh\necho the database did not start\nexit 1\n' >"$FAILING/.sous/scripts/setup.sh"
chmod +x "$FAILING/.sous/scripts/setup.sh"
echo '{ "setup": ".sous/scripts/setup.sh" }' >"$FAILING/.sous/config.json"
git -C "$FAILING" init -q -b main
git -C "$FAILING" -c user.email=qa@example.com -c user.name=qa -c commit.gpgsign=false add -A
git -C "$FAILING" -c user.email=qa@example.com -c user.name=qa -c commit.gpgsign=false commit -q -m setup

NOTIFY_LOG=$WORLD/notify.jsonl
: >"$NOTIFY_LOG"
lines_of() { jq -c --arg run "$2" 'select(.run == $run)' "$1" 2>/dev/null; }
count_of() { lines_of "$1" "$2" | grep -c . ; }

# until_lines <file> <run> <n>: waits at most LOOK+5 seconds for the run's n-th line.
until_lines() {
  for _ in $(seq 1 $((LOOK + 5))); do
    [ "$(count_of "$1" "$2")" -ge "$3" ] && return 0
    sleep 1
  done
  return 1
}

echo
echo "Part 1: SOUS_NOTIFY_LOG=$NOTIFY_LOG in the server's environment"
export SOUS_NOTIFY_LOG=$NOTIFY_LOG
start_run gate
WAITS=$RUN
SERVER1=$(server_pid)
same "the server $SERVER1 has SOUS_NOTIFY_LOG in its environment" "$(ps eww -o command= -p "$SERVER1" | tr ' ' '\n' | grep -c "^SOUS_NOTIFY_LOG=$NOTIFY_LOG$")" 1
start_run question
ASKS=$RUN
start_run broken
BLOCKED=$RUN
start_run finish --word thirty
DONE=$RUN
FAILED=$(cd "$FAILING" && $SOUS run broken)
RUNS+=("$FAILED")
note "runs: waits $WAITS, asks $ASKS, blocked $BLOCKED, done $DONE, failed $FAILED"
unset SOUS_NOTIFY_LOG

wait_run "$WAITS" 120
same "run $WAITS waits for the approval (wait exits 3)" "$WAIT_CODE" 3
wait_run "$ASKS" 600
same "run $ASKS waits for an answer (wait exits 3)" "$WAIT_CODE" 3
same "its wait is a question" "$(jq -r '.waits[0].kind' <<<"$WAITED")" question
wait_run "$BLOCKED" 120
same "run $BLOCKED is blocked (wait exits 6)" "$WAIT_CODE" 6
wait_run "$DONE" 600
same "run $DONE is done (wait exits 0)" "$WAIT_CODE" 0
WAITED=$(cd "$FAILING" && $SOUS wait "$FAILED" --timeout 120 --json)
same "run $FAILED failed (wait exits 1)" "$?" 1

for id in "$WAITS" "$ASKS" "$BLOCKED" "$DONE" "$FAILED"; do
  until_lines "$NOTIFY_LOG" "$id" 1 || true
done
note "one more look of the server, $LOOK seconds, to see no second line"
sleep "$LOOK"
cp "$NOTIFY_LOG" "$EVIDENCE/notify-part-1.jsonl"
echo "--   SOUS_NOTIFY_LOG holds:"
sed 's/^/       /' "$NOTIFY_LOG"

expect_one() {
  local label=$1 file=$2 id=$3 status=$4 title=$5 text=$6 line
  same "$label: run $id sent one notification" "$(count_of "$file" "$id")" 1
  line=$(lines_of "$file" "$id" | head -1)
  same "$label: its status" "$(jq -r .status <<<"$line")" "$status"
  same "$label: its title" "$(jq -r .title <<<"$line")" "$title"
  same "$label: its text" "$(jq -r .text <<<"$line")" "$text"
}
expect_one "waits for an approval" "$NOTIFY_LOG" "$WAITS" waiting gate "Ship it today?"
expect_one "waits for an answer" "$NOTIFY_LOG" "$ASKS" waiting question "Which color should the button be?"
expect_one "blocked" "$NOTIFY_LOG" "$BLOCKED" blocked broken "$(jq -r .reason "$SOUS_HOME/runs/$BLOCKED/run.json" | head -1)"
expect_one "ends done" "$NOTIFY_LOG" "$DONE" done "finish: thirty" "All thirty tests pass."
expect_one "ends failed" "$NOTIFY_LOG" "$FAILED" failed broken "$(jq -r .reason "$SOUS_HOME/runs/$FAILED/run.json" | head -1)"
note "the blocked run's reason: $(jq -r .reason "$SOUS_HOME/runs/$BLOCKED/run.json")"
note "the failed run's reason: $(jq -r .reason "$SOUS_HOME/runs/$FAILED/run.json")"

echo
echo "The approved run ends, which is its second notification:"
sous approve "$WAITS" --exit ship --note "Ship." >/dev/null
same "approve exits 0" "$?" 0
wait_run "$WAITS" 120
same "run $WAITS is done after the approval" "$WAIT_CODE" 0
until_lines "$NOTIFY_LOG" "$WAITS" 2 || true
sleep "$LOOK"
same "run $WAITS sent two notifications in all, waits then done" "$(lines_of "$NOTIFY_LOG" "$WAITS" | jq -r .status | tr '\n' ' ')" "waiting done "
same "the other four runs sent no more" "$(jq -r .run "$NOTIFY_LOG" | grep -vc "^$WAITS$")" 4
cp "$NOTIFY_LOG" "$EVIDENCE/notify-part-1.jsonl"
for id in "$WAITS" "$BLOCKED" "$DONE"; do keep "$SOUS_HOME/runs/$id/events.jsonl" "events-$id.jsonl"; done

echo
echo "Part 2: SOUS_NOTIFY_LOG unset, a fake osascript first on the server's PATH"
kill "$SERVER1"
for _ in $(seq 1 50); do alive "$SERVER1" || break; sleep 0.1; done
check "the server $SERVER1 of part 1 stopped" bash -c "! kill -0 $SERVER1 2>/dev/null"
FAKE=$WORLD/fake-bin
OSA_LOG=$WORLD/osascript.log
mkdir -p "$FAKE"
cat >"$FAKE/osascript" <<EOF
#!/bin/sh
# Writes its arguments as one line, each followed by a tab, in one write, since the server runs
# several at once. It shows nothing.
line=\$(printf '%s\t' "\$@")
printf '%s\n' "\$line" >>"$OSA_LOG"
EOF
chmod +x "$FAKE/osascript"
: >"$OSA_LOG"
lines_before=$(wc -l <"$NOTIFY_LOG" | tr -d ' ')
PATH="$FAKE:$PATH" start_run gate
WAITS2=$RUN
SERVER2=$(server_pid)
if [ "$SERVER2" != "$SERVER1" ]; then ok "a new server $SERVER2 started"; else bad "the server is still $SERVER1"; fi
same "the new server has no SOUS_NOTIFY_LOG" "$(ps eww -o command= -p "$SERVER2" | tr ' ' '\n' | grep -c '^SOUS_NOTIFY_LOG=')" 0
same "the new server's PATH starts with the fake osascript's folder" "$(ps eww -o command= -p "$SERVER2" | tr ' ' '\n' | grep '^PATH=' | cut -d: -f1)" "PATH=$FAKE"
start_run broken
BLOCKED2=$RUN
start_run finish --word forty
DONE2=$RUN
wait_run "$WAITS2" 120
same "run $WAITS2 waits (wait exits 3)" "$WAIT_CODE" 3
wait_run "$BLOCKED2" 120
same "run $BLOCKED2 is blocked (wait exits 6)" "$WAIT_CODE" 6
wait_run "$DONE2" 600
same "run $DONE2 is done (wait exits 0)" "$WAIT_CODE" 0

osa_calls() { grep -c . "$OSA_LOG"; }
for _ in $(seq 1 $((LOOK + 5))); do [ "$(osa_calls)" -ge 3 ] && break; sleep 1; done
sleep "$LOOK"
cp "$OSA_LOG" "$EVIDENCE/osascript-args.log"
echo "--   the fake osascript got:"
sed 's/^/       /' "$OSA_LOG"
same "osascript ran three times" "$(osa_calls)" 3
same "each time with -e and one script" "$(grep -c "^-e	display notification \"[^\"]*\" with title \"[^\"]*\"	$" "$OSA_LOG")" 3
has "the waiting run's notification" "$OSA_LOG" 'display notification "Ship it today?" with title "gate"'
has "the blocked run's notification" "$OSA_LOG" "display notification \"$(jq -r .reason "$SOUS_HOME/runs/$BLOCKED2/run.json" | head -1)\" with title \"broken\""
has "the done run's notification" "$OSA_LOG" 'display notification "All forty tests pass." with title "finish: forty"'
same "SOUS_NOTIFY_LOG got no line from the new server" "$(wc -l <"$NOTIFY_LOG" | tr -d ' ')" "$lines_before"
same "the runs of part 1 sent nothing again on the new server" "$(grep -c 'Ship it today?\|Which color\|thirty' "$OSA_LOG")" 1

finish
