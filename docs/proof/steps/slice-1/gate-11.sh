#!/usr/bin/env bash
# Gate 11: each entry of an agent step has, in its entry.json, the usage its program reported.
#
# The workflow spend has two agent steps that take turns: talk.1, other.1, talk.2, other.2. talk.1
# asks the person a question, so its entry takes two turns. talk.2 goes on in talk.1's session, and
# other.2 in other.1's, so a session spans two entries and its usage must be split between them.
# Each entry.json must hold usage with numbers that add up to its total. For a Claude Code entry,
# the usage must equal what Claude Code wrote for the same messages in its own session file: the
# usage of each assistant message whose time is within the entry, counted once per message id.
# Its costUsd must be the entry's own cost: about what its own tokens cost, at the price of a token
# that the first one-turn entry of a session shows.
#
# H1 is talk's harness, Claude Code by default. H2 is other's, Codex by default. For a Codex entry
# the script checks the numbers and the total, and does not read Codex's own files.
#
#   bash docs/proof/steps/slice-1/gate-11.sh                 talk on Claude Code, other on Codex
#   H2=claude bash docs/proof/steps/slice-1/gate-11.sh       both on Claude Code
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
H1=${H1:-claude}
H2=${H2:-codex}
GATE=11
if [ "$H1" = claude ] && [ "$H2" = claude ]; then NAME=gate-11-on-claude; else NAME=gate-11; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harnesses: talk $H1, other $H2"

cat >"$PROJECT/.sous/workflows/spend.yaml" <<EOF
name: spend
steps:
  - id: talk
    harness: $H1
    model: $(model_of "$H1")
    effort: $EFFORT
    prompt: |
      This is a test that counts tokens, so follow these rules exactly. Look at the line "This is entry N" of this message. If N is 1, call the tool ask with the question "Which color?", then end your turn. When the answer comes, call the tool handoff with the message "COLOR: " followed by the answer. If N is 2 or more, call the tool handoff with the message "AGAIN" at once. Do nothing else.
  - id: other
    harness: $H2
    model: $(model_of "$H2")
    effort: $EFFORT
    prompt: |
      This is a test, so follow these rules exactly and do not judge anything. Look at the line "This is entry N" of this message. If N is 1, call the tool handoff with to "talk" and the message "BACK". If N is 2 or more, call the tool handoff with to "done" and the message "END". Do nothing else.
    to:
      - step: talk
        when: This is entry 1.
      - step: done
        when: This is entry 2 or more.
EOF
commit_project spend
cp "$PROJECT/.sous/workflows/spend.yaml" "$EVIDENCE/"

start_run spend || finish
wait_run "$RUN"
same "the run waits for talk.1's question" "$(jq -r '[.waits[]? | .kind + " " + .entry] | join(", ")' <<<"$WAITED")" "question talk.1"
same "wait exit code for a waiting run" "$WAIT_CODE" 3
told_at=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
sous tell "$RUN" TEAL
same "tell exit code" "$?" 0
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code for a run done" "$WAIT_CODE" 0
same "the entries, in order" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "talk.1 other.1 talk.2 other.2 "
same "talk.1 took two turns" "$(entry_field talk/1 .turns)" 2
same "talk.1 handed off the answer" "$(cat "$RUN_DIR/steps/talk/1/message.md")" "COLOR: TEAL"
same "talk.2 continues talk.1's session" "$(entry_field talk/2 .session)" "$(entry_field talk/1 .session)"
same "other.2 continues other.1's session" "$(entry_field other/2 .session)" "$(entry_field other/1 .session)"

# usage_of <session file> <from> <to>: the usage Claude Code wrote for the assistant messages in the
# window, each message id once (it writes a message once per content block, with the same usage).
usage_of() {
  jq -s -c -S --arg a "$2" --arg b "$3" '
    [.[] | select(.type=="assistant" and .message.model != "<synthetic>" and .message.usage != null and .timestamp >= $a and .timestamp <= $b)]
    | group_by(.message.id) | map(last.message.usage)
    | { input: (map(.input_tokens // 0) | add // 0), output: (map(.output_tokens // 0) | add // 0),
        cacheRead: (map(.cache_read_input_tokens // 0) | add // 0), cacheWrite: (map(.cache_creation_input_tokens // 0) | add // 0) }' "$1"
}
# messages_in <session file> <from> <to>: how many assistant messages are in the window.
messages_in() {
  jq -s --arg a "$2" --arg b "$3" '[.[] | select(.type=="assistant" and .message.model != "<synthetic>" and .timestamp >= $a and .timestamp <= $b) | .message.id] | unique | length' "$1"
}

echo
for e in talk/1 other/1 talk/2 other/2; do
  step=${e%/*}
  harness=$H1
  [ "$step" = other ] && harness=$H2
  f=$RUN_DIR/steps/$e/entry.json
  u=$(jq -c .usage "$f")
  echo "--   ${e/\//.} ($harness): turns $(jq .turns "$f"), model $(jq -r .model "$f"), usage $u"
  check "${e/\//.}: entry.json has usage" jq -e '.usage | type == "object"' "$f"
  check "${e/\//.}: the four counts are numbers, at least 0" jq -e '.usage | [.input, .output, .cacheRead, .cacheWrite] | all(type == "number" and . >= 0)' "$f"
  check "${e/\//.}: the program wrote some output and read some input" jq -e '.usage.output > 0 and (.usage.input + .usage.cacheRead + .usage.cacheWrite) > 0' "$f"
  same "${e/\//.}: total is the sum of the four" "$(jq '.usage.total' "$f")" "$(jq '.usage | .input + .output + .cacheRead + .cacheWrite' "$f")"
  if [ "$harness" = claude ]; then
    check "${e/\//.}: Claude Code's cost is in it" jq -e '.usage.costUsd | type == "number" and . > 0' "$f"
    session=$(jq -r .session "$f")
    from=$(jq -r .startedAt "$f")
    to=$(jq -r .endedAt "$f")
    sfile=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
    if [ -z "$sfile" ]; then
      bad "${e/\//.}: Claude Code's file of session $session was found"
      continue
    fi
    mkdir -p "$EVIDENCE/claude-sessions"
    jq -c 'select(.type=="assistant") | {timestamp, id: .message.id, model: .message.model, usage: .message.usage}' "$sfile" >"$EVIDENCE/claude-sessions/$session.usage.jsonl"
    theirs=$(usage_of "$sfile" "$from" "$to")
    ours=$(jq -c -S '.usage | {input, output, cacheRead, cacheWrite}' "$f")
    note "Claude Code's session file, $(messages_in "$sfile" "$from" "$to") messages from $from to $to: $theirs"
    same "${e/\//.}: the usage is what Claude Code wrote for the entry's messages" "$ours" "$theirs"
  else
    note "${e/\//.} runs on $harness: its own files are not read"
  fi
done

# The cost. Claude Code reports total_cost_usd, and after a resume that figure holds what the
# session cost before (cost-probe.sh shows it on Claude Code alone). An entry's cost must be its own,
# so it must be about what its own tokens cost. The price of a token comes from the entries that
# are the first of their session and took one turn, whose figure can hold nothing earlier, with
# Anthropic's ratios: output 5 times the input price, a cache read 0.1 and a cache write 1.25.
# The check allows a factor of 1.5 either way, for 1-hour cache writes at 2.
echo
weighted='.usage | .input + 5 * .output + .cacheRead / 10 + 1.25 * .cacheWrite'
order=$(jq -r 'select(.kind=="entered") | .entry | sub("\\."; "/")' "$RUN_DIR/events.jsonl")
seen=" "
rates=
for e in $order; do
  step=${e%/*}
  harness=$H1
  [ "$step" = other ] && harness=$H2
  f=$RUN_DIR/steps/$e/entry.json
  session=$(jq -r .session "$f")
  if [ "$harness" = claude ] && [ "${seen#* "$session" }" = "$seen" ] && [ "$(jq .turns "$f")" = 1 ]; then
    rates="$rates $(jq "(.usage.costUsd) / ($weighted)" "$f")"
  fi
  seen="$seen$session "
done
if [ -z "$rates" ]; then
  note "no Claude Code entry is the first of its session with one turn, so the cost is not checked"
else
  rate=$(echo "$rates" | tr ' ' '\n' | grep . | jq -s 'add / length')
  note "the price of a weighted token, from the first entries of a session with one turn:$rates"
  for e in $order; do
    step=${e%/*}
    harness=$H1
    [ "$step" = other ] && harness=$H2
    [ "$harness" = claude ] || continue
    f=$RUN_DIR/steps/$e/entry.json
    own=$(jq --argjson rate "$rate" "($weighted) * \$rate" "$f")
    ratio=$(jq --argjson own "$own" '.usage.costUsd / $own * 100 | round / 100' "$f")
    note "${e/\//.}: costUsd $(jq .usage.costUsd "$f"), its own tokens cost about $own, $ratio times"
    check "${e/\//.}: costUsd is the entry's own cost, within a factor of 1.5" jq -e --argjson own "$own" '.usage.costUsd <= 1.5 * $own and .usage.costUsd >= $own / 1.5' "$f"
  done
fi

if [ "$H1" = claude ]; then
  echo
  f=$RUN_DIR/steps/talk/1/entry.json
  sfile=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$(jq -r .session "$f").jsonl" 2>/dev/null | head -1)
  if [ -n "$sfile" ]; then
    before=$(messages_in "$sfile" "$(jq -r .startedAt "$f")" "$told_at")
    after=$(messages_in "$sfile" "$told_at" "$(jq -r .endedAt "$f")")
    note "talk.1: $before messages before the tell, $after after"
    check "talk.1's usage counts messages of both turns" test "$before" -gt 0 -a "$after" -gt 0
    all=$(usage_of "$sfile" 0 9)
    both=$(jq -c -S -s '{input: (map(.usage.input) | add), output: (map(.usage.output) | add), cacheRead: (map(.usage.cacheRead) | add), cacheWrite: (map(.usage.cacheWrite) | add)}' "$RUN_DIR/steps/talk/1/entry.json" "$RUN_DIR/steps/talk/2/entry.json")
    same "talk.1 and talk.2 add up to the whole session" "$both" "$all"
  fi
fi

finish
