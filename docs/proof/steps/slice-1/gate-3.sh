#!/usr/bin/env bash
# Gate 3: in a review loop, the reviewer sends the work back once and then ends the run. The
# implementer continues one session across its two entries, and the fresh reviewer has two.
#
# implement appends a line to work.txt and hands off. review has `fresh: true` and two exits,
# implement and done. Its prompt tells it to send the work back in its entry 1 and to end the run
# in its entry 2, by the entry number its message gives. The proof is in the run's files: the
# exits review named in its handoff calls, the session ids in the four entry.json files, and the
# context, which sous sends once per session.
#
# HI and HR are the harnesses of implement and review, Claude Code by default.
#
#   bash docs/proof/steps/slice-1/gate-3.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
HI=${HI:-claude}
HR=${HR:-claude}
GATE=3
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: implement $HI, review $HR"

cat >"$PROJECT/.sous/workflows/loop.yaml" <<EOF
name: loop
context: |
  This run checks a review loop. CONTEXT-MARK-3
steps:
  - id: implement
    harness: $HI
    model: $(model_of "$HI")
    effort: $EFFORT
    prompt: |
      Append one line to the file work.txt in your folder (create it if it is missing). The line is "work, entry N", where N is the entry number of this step from the line "This is entry N" of this message. Then call the tool handoff with the message "Done: work, entry N." Do nothing else.
  - id: review
    harness: $HR
    model: $(model_of "$HR")
    effort: $EFFORT
    fresh: true
    prompt: |
      This is a test of a review loop, so follow these rules exactly and do not judge the work. Look at the line "This is entry N" of this message. If N is 1, call the tool handoff with to "implement" and the message "Add one more line." If N is 2 or more, call the tool handoff with to "done" and the message "SHIPPED after entry N." Do nothing else.
    to:
      - step: implement
        when: The work needs another pass.
      - step: done
        when: The work is good.
EOF
commit_project loop
cp "$PROJECT/.sous/workflows/loop.yaml" "$EVIDENCE/"

start_run loop || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0
same "the entries, in order" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "implement.1 review.1 implement.2 review.2 "
same "review's exits, in order" "$(jq -r 'select(.kind=="handoff" and (.entry|startswith("review"))) | .entry + ">" + .exit' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "review.1>implement review.2>done "
has "the result is review.2's message" <(jq -r .result <<<"$WAITED") "SHIPPED"

# review named the exit in each handoff call, in its transcript.
for n in 1 2; do
  calls=$(transcript "review/$n" | jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text')
  echo "--   review.$n handoff calls: $calls"
done
same "review.1 called handoff with to implement" "$(transcript review/1 | jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .to')" implement
same "review.2 called handoff with to done" "$(transcript review/2 | jq -r 'select(.kind=="toolCall" and (.toolName // "" | test("handoff"))) | .text | fromjson | .to')" done

# Sessions: implement keeps one across its two entries, and review gets a new one at each.
i1=$(entry_field implement/1 .session)
i2=$(entry_field implement/2 .session)
r1=$(entry_field review/1 .session)
r2=$(entry_field review/2 .session)
note "sessions: implement.1 $i1, implement.2 $i2, review.1 $r1, review.2 $r2"
check "each entry has a session" test -n "$i1" -a -n "$i2" -a -n "$r1" -a -n "$r2" -a "$i1" != null -a "$i2" != null -a "$r1" != null -a "$r2" != null
same "implement.2 continues implement.1's session" "$i2" "$i1"
check "review.2 has a session other than review.1's" test "$r1" != "$r2"
check "review's sessions are not implement's" test "$r1" != "$i1" -a "$r2" != "$i1"
same "state.json keeps implement's session" "$(jq -r '.frames[""].sessions.implement.id' "$RUN_DIR/state.json")" "$i1"

# The context comes once per session: in implement.1, not implement.2, and in both review entries.
has "implement.1 got the context" "$RUN_DIR/steps/implement/1/input.md" "CONTEXT-MARK-3"
lacks "implement.2 did not get the context again" "$RUN_DIR/steps/implement/2/input.md" "CONTEXT-MARK-3"
has "review.1 got the context" "$RUN_DIR/steps/review/1/input.md" "CONTEXT-MARK-3"
has "review.2, a new session, got the context" "$RUN_DIR/steps/review/2/input.md" "CONTEXT-MARK-3"
has "implement.2 got review's message" "$RUN_DIR/steps/implement/2/input.md" "The step review handed off to this step with this message:"
has "implement.2 is entry 2" "$RUN_DIR/steps/implement/2/input.md" "This is entry 2."
has "review.2 is entry 2" "$RUN_DIR/steps/review/2/input.md" "This is entry 2."

# Claude Code's own record of implement's session holds the messages of both entries.
if [ "$HI" = claude ]; then
  session_file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$i1.jsonl" 2>/dev/null | head -1)
  note "Claude Code's file of implement's session: $session_file"
  if [ -n "$session_file" ]; then
    check "Claude Code's session holds implement's entry 1" grep -q "This is entry 1." "$session_file"
    check "Claude Code's session holds implement's entry 2" grep -q "This is entry 2." "$session_file"
    grep -o '"This is entry [0-9]*\.' "$session_file" | sort | uniq -c
  else
    bad "Claude Code's file of implement's session was found"
  fi
fi

# The work file has the two lines, one per entry of implement.
folder=$(jq -r .folder "$RUN_DIR/run.json")
cp "$folder/work.txt" "$EVIDENCE/work.txt" 2>/dev/null
note "work.txt: $(tr '\n' '|' <"$folder/work.txt" 2>/dev/null)"
same "work.txt has a line per entry of implement" "$(grep -c 'work, entry' "$folder/work.txt" 2>/dev/null)" 2

finish
