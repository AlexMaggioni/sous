#!/usr/bin/env bash
# Gate 7: a loop with a cap blocks at the cap, with the reason, the worktree and the sessions kept.
# A resume allows one more entry.
#
# work has `max_entries: 1`. review sends the work back in its entry 1 and ends the run in its
# entry 2, by the entry number its message gives. So the exit of review.1 would make work's entry 2,
# and the run blocks there. The proof: the status and reason, the worker gone, the worktree and its
# branch there, the sessions in state.json, then after `resume` a work.2 in work.1's session and the
# run done.
#
# The reason's words for a cap of 1 are those of decision 60: "The step work was entered once, its
# cap." The first pass checked the words the engine then had, "entered 1 times".
#
# HW and HR are the harnesses of work and review, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-7.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa12/packages/cli2/dist/cli.js"}
HW=${HW:-claude}
HR=${HR:-claude}
GATE=7
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: work $HW, review $HR"

cat >"$PROJECT/.sous/workflows/capped.yaml" <<EOF
name: capped
steps:
  - id: work
    harness: $HW
    model: $(model_of "$HW")
    effort: $EFFORT
    max_entries: 1
    prompt: |
      Append the line "work, entry N" to the file work.txt in your folder (create it if it is missing), where N is the entry number of this step from the line "This is entry N" of this message. Then call the tool handoff with the message "Done: work, entry N." Do nothing else.
  - id: review
    harness: $HR
    model: $(model_of "$HR")
    effort: $EFFORT
    prompt: |
      This is a test of a loop with a cap, so follow these rules exactly and do not judge the work. Look at the line "This is entry N" of this message. If N is 1, call the tool handoff with to "work" and the message "Do one more pass." If N is 2 or more, call the tool handoff with to "done" and the message "SHIPPED after entry N." Do nothing else.
    to:
      - step: work
        when: The work needs another pass.
      - step: done
        when: The work is good.
EOF
commit_project capped
cp "$PROJECT/.sous/workflows/capped.yaml" "$EVIDENCE/"

REASON="The step work was entered once, its cap."
start_run capped || finish
wait_run "$RUN"
echo "$WAITED" | jq -c '{status, reason, waits}'
mkdir -p "$EVIDENCE/blocked"
cp "$RUN_DIR/run.json" "$RUN_DIR/state.json" "$RUN_DIR/events.jsonl" "$EVIDENCE/blocked/"
same "the run blocked" "$(jq -r .status <<<"$WAITED")" blocked
same "wait exit code" "$WAIT_CODE" 6
same "the reason, in run.json, word for word" "$(jq -r .reason "$RUN_DIR/run.json")" "$REASON"
same "the reason wait gives, word for word" "$(jq -r .reason <<<"$WAITED")" "$REASON"
same "the entries before the block" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "work.1 review.1 "
same "review.1 sent the work back" "$(jq -r 'select(.kind=="handoff") | .entry + ">" + .exit' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "work.1>review review.1>work "
same "the blocked event's reason, word for word" "$(jq -r 'select(.kind=="blocked") | .reason' "$RUN_DIR/events.jsonl")" "$REASON"
sous status "$RUN" >"$EVIDENCE/blocked/status.txt" 2>&1
cat "$EVIDENCE/blocked/status.txt"
# sous2 writes the reason after the status, "blocked: <reason>", where the dev command wrote
# "Reason: <reason>".
same "status shows the reason, word for word" "$(grep '^blocked: ' "$EVIDENCE/blocked/status.txt")" "blocked: $REASON"

pid=$(jq -r .pid "$RUN_DIR/run.json")
if [ -n "$pid" ] && [ "$pid" != null ] && kill -0 "$pid" 2>/dev/null; then bad "the worker ended (pid $pid is alive)"; else ok "the worker ended (pid $pid)"; fi
folder=$(jq -r .folder "$RUN_DIR/run.json")
branch=$(jq -r .branch "$RUN_DIR/run.json")
note "worktree $folder, branch $branch"
check "the worktree is kept" test -d "$folder"
check "the worktree's branch is kept" git -C "$PROJECT" rev-parse --verify --quiet "refs/heads/$branch"
check "the worktree still has work.txt" test -f "$folder/work.txt"
w1=$(entry_field work/1 .session)
r1=$(entry_field review/1 .session)
same "state.json keeps work's session" "$(jq -r '.frames[""].sessions.work.id' "$RUN_DIR/state.json")" "$w1"
same "state.json keeps review's session" "$(jq -r '.frames[""].sessions.review.id' "$RUN_DIR/state.json")" "$r1"

echo "== resume"
sous resume "$RUN"
same "resume exit code" "$?" 0
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0
same "the entries" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "work.1 review.1 work.2 review.2 "
has "work.2 is the one more entry" "$RUN_DIR/steps/work/2/input.md" "This is entry 2 of at most 2."
has "work.2 got review's message" "$RUN_DIR/steps/work/2/input.md" "Do one more pass."
same "work.2 continues work.1's session" "$(entry_field work/2 .session)" "$w1"
same "review.2 continues review.1's session" "$(entry_field review/2 .session)" "$r1"
same "the worktree is the same" "$(jq -r .folder "$RUN_DIR/run.json")" "$folder"
same "work.txt has a line per entry of work" "$(grep -c 'work, entry' "$folder/work.txt" 2>/dev/null)" 2
cp "$folder/work.txt" "$EVIDENCE/work.txt" 2>/dev/null
has "the result" <(jq -r .result <<<"$WAITED") "SHIPPED"

finish
