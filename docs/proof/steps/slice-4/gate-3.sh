#!/usr/bin/env bash
# Gate 3: an agent starts two helpers, ends its turn, gets both results and hands off. The tree
# shows the helpers under the entry.
#
# The workflow `team` has one agent step, `work`, on real Claude Code (haiku, low effort; MODEL=
# sonnet reruns it on Sonnet). Its prompt tells it to start the helpers alpha and beta with the
# tool start, then end its turn without a handoff. Each helper runs `bash nap.sh`, which sleeps 30
# seconds, then reads a committed file, alpha.txt or beta.txt, that holds a random code, and hands
# it off. The step's prompt holds neither code, so only the helpers' results can give it both.
#
# While the helpers work, the script reads `sous2 status <run> --tree` and the API's run, and
# checks the helpers' lines under the entry work.1. Then it checks the starter's transcript: the
# two start calls in its first turn and no handoff there, the note it read when each result came
# ("The helper alpha is done. ..."), and its handoff with both codes, after both results.
#
#   bash docs/proof/steps/slice-4/gate-3.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa4/packages/cli2/dist/cli.js"}
GATE=3
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

MODEL=${MODEL:-haiku}
ALPHA=ALPHA-$RANDOM$RANDOM
BETA=BETA-$RANDOM$RANDOM
printf 'sleep 30\necho SLEPT\n' >"$PROJECT/nap.sh"
echo "$ALPHA" >"$PROJECT/alpha.txt"
echo "$BETA" >"$PROJECT/beta.txt"
cat >"$PROJECT/.sous/workflows/team.yaml" <<EOF
name: team
steps:
  - id: work
    model: $MODEL
    prompt: |
      You lead two helpers. Do not read alpha.txt or beta.txt yourself.
      1. Call the tool start with name "alpha", why "reads alpha.txt", and prompt: Run the shell command "bash nap.sh" in the foreground and wait until it ends, about 30 seconds. Then read the file alpha.txt and call the tool handoff with its content, exactly, as your message.
      2. Call the tool start with name "beta", why "reads beta.txt", and prompt: Run the shell command "bash nap.sh" in the foreground and wait until it ends, about 30 seconds. Then read the file beta.txt and call the tool handoff with its content, exactly, as your message.
      3. End your turn now, without a handoff. The helpers' results come to you as messages.
      4. Each time a helper's result comes, check whether a helper of yours still works. While one still works, end your turn without a handoff and wait for it.
      5. Once both results have come, call the tool handoff with the message "alpha said <alpha's message>, beta said <beta's message>".
EOF
commit_project gate-3
cp "$PROJECT/.sous/workflows/team.yaml" "$PROJECT/nap.sh" "$PROJECT/alpha.txt" "$PROJECT/beta.txt" "$EVIDENCE/"
note "model of the step: $MODEL; codes: $ALPHA $BETA"

start_run team || finish
STARTER=work.1

echo
echo "== the tree while the helpers work"
seen=
for _ in $(seq 1 300); do
  view=$(sous status "$RUN" --json 2>/dev/null)
  working=$(jq -r '[.frame.steps[0].entries[0].frames[]? | select(.kind=="helper" and (.ended|not)) | .path] | join(" ")' <<<"$view" 2>/dev/null)
  if [ "$working" = "work.1/~alpha work.1/~beta" ] || [ "$working" = "work.1/~beta work.1/~alpha" ]; then
    tree=$(sous status "$RUN" --tree)
    after=$(sous status "$RUN" --json)
    still=$(jq -r '[.frame.steps[0].entries[0].frames[]? | select(.kind=="helper" and (.ended|not)) | .path] | sort | join(" ")' <<<"$after")
    if [ "$still" = "work.1/~alpha work.1/~beta" ]; then
      echo "$tree" | tee "$EVIDENCE/status-tree-working.txt"
      jq . <<<"$view" >"$EVIDENCE/status-working.json"
      seen=1
      break
    fi
  fi
  status=$(jq -r .status <<<"$view" 2>/dev/null)
  [ "$status" = running ] || [ -z "$status" ] || break
  sleep 1
done
if [ -n "$seen" ]; then ok "both helpers worked at once, and the tree was read while they did"; else bad "both helpers worked at once"; fi
T=$EVIDENCE/status-tree-working.txt
# Lines, in order: the step work at depth 1, each helper's line at depth 2 under work.1, and its step main at depth 3.
check "the tree lists the step work, then helper alpha with its step main, then helper beta with its step main, each under the one before" \
  node -e '
    const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n");
    const want = [/^  work  \S+  \(work\.1 \S+\)$/, /^    helper alpha: reads alpha\.txt$/, /^      main  \S+  \(work\.1\/~alpha\/main\.1 \S+\)$/,
                  /^    helper beta: reads beta\.txt$/, /^      main  \S+  \(work\.1\/~beta\/main\.1 \S+\)$/];
    let at = 0;
    for (const re of want) { const i = lines.findIndex((l, n) => n >= at && re.test(l)); if (i < 0) { console.error("missing " + re); process.exit(1); } at = i + 1; }
    const nested = lines.slice(lines.findIndex((l) => /^  work /.test(l)) + 1, at);
    if (nested.some((l) => /^  \S/.test(l))) process.exit(1);' "$T"
sed -n 's/^\(      main.*\)$/--   helper step line: \1/p' "$T"
same "the API's entry work.1 holds the two helper frames" "$(jq -r '.frame.steps[0].entries[0].frames | map(.path + " " + .kind) | sort | join(",")' "$EVIDENCE/status-working.json")" "work.1/~alpha helper,work.1/~beta helper"

wait_run "$RUN"
keep_run run
sous status "$RUN" --tree | tee "$EVIDENCE/status-tree-done.txt"
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exits 0" "$WAIT_CODE" 0

echo
echo "== the starter's transcript"
transcript "$STARTER" | jq -c '{turn, role, kind, toolName, text: (.text[0:200])}' | tee "$EVIDENCE/work-transcript-short.txt"
same "the starter's start calls, in turn 1" \
  "$(transcript "$STARTER" | jq -r 'select(.kind=="toolCall" and .toolName=="mcp__sous__start") | "\(.turn) " + (.text | fromjson | .name)' | tr '\n' ' ')" "1 alpha 1 beta "
same "sous answered each start with \"Started the helper <name>:\"" \
  "$(transcript "$STARTER" | jq -r 'select(.kind=="toolResult" and (.text|startswith("Started the helper"))) | .text | split(":")[0]' | tr '\n' ',')" "Started the helper alpha,Started the helper beta,"
same "the starter ended turn 1 without a handoff" "$(transcript "$STARTER" | jq -r 'select(.turn==1 and .kind=="toolCall" and .toolName=="mcp__sous__handoff") | .turn')" ""
same "the run records one handoff of work.1" "$(jq -r 'select(.kind=="handoff" and .entry=="work.1") | .to' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "done "
same "the starter read neither file itself" "$(transcript "$STARTER" | jq -r 'select(.kind=="toolCall" and .toolName!="mcp__sous__start") | .text' | grep -cE 'alpha\.txt|beta\.txt')" 0

# What the agent read, from Claude Code's own file of its session: each message it got and each
# tool call it made, in order. sous's transcript keeps only the message after a note, so the notes
# are read here. Only the messages are copied, not Claude Code's system lines.
session=$(entry_field "$STARTER" .session)
file=$(find "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects" -name "$session.jsonl" 2>/dev/null | head -1)
READ=$EVIDENCE/work-session-messages.jsonl
jq -c 'select(.type=="user" or .type=="assistant") | {type, timestamp, content: (.message.content | if type=="string" then . else map(if .type=="text" then {text} elif .type=="tool_use" then {tool_use: .name, input} elif .type=="tool_result" then {tool_result: .content} else {(.type): true} end) end)}' "$file" >"$READ" 2>/dev/null
check "Claude Code's file of the starter's session $session was found" test -s "$READ"
# The text of each message the agent got, one per record, with the blocks joined.
jq -r 'select(.type=="user") | .content | if type=="string" then . else (map(.text // empty) | join("")) end | select(test("The helper (alpha|beta) is done")) | "---\n" + .' "$READ" | tee "$EVIDENCE/helper-notes.txt"
check "a note came with alpha's result: \"The helper alpha is done. <count> The message below is from alpha.\" then $ALPHA" \
  grep -qzE "The helper alpha is done\. (1 of your 2 helpers still works: beta\.|No helper of yours still works\.) The message below is from alpha\.[[:space:]]+$ALPHA" "$EVIDENCE/helper-notes.txt"
check "a note came with beta's result: \"The helper beta is done. <count> The message below is from beta.\" then $BETA" \
  grep -qzE "The helper beta is done\. (1 of your 2 helpers still works: alpha\.|No helper of yours still works\.) The message below is from beta\.[[:space:]]+$BETA" "$EVIDENCE/helper-notes.txt"
same "of the notes, the first says the other helper still works and a later one says none does" \
  "$(grep -oE '1 of your 2 helpers still works: (alpha|beta)\.|No helper of yours still works\.' "$EVIDENCE/helper-notes.txt" | sed 's/: .*/:/' | uniq | tr '\n' '|')" "1 of your 2 helpers still works:|No helper of yours still works.|"
note "times each helper's note reached the starter: alpha $(grep -c 'The helper alpha is done' "$EVIDENCE/helper-notes.txt"), beta $(grep -c 'The helper beta is done' "$EVIDENCE/helper-notes.txt")"
note "handoff calls the starter made: $(jq -r 'select(.type=="assistant") | .content | if type=="array" then .[] else empty end | select(.tool_use=="mcp__sous__handoff") | .input.message' "$READ" | wc -l | tr -d ' '); the replies to them:"
jq -r '.content | if type=="array" then .[] else empty end | .tool_result // empty | if type=="string" then . else (map(.text) | join("")) end | select(test("^Handed off|doesn.t want|^The handoff"))' "$READ" | sed 's/^/--     /'
# The handoff that went through came after both results: its call is the last handoff call, after the first note of each helper.
check "the starter's handoff that went through was called after both helpers' notes reached it" node -e '
  const lines = require("fs").readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const text = (c) => (typeof c === "string" ? c : c.map((b) => b.text ?? "").join(""));
  const at = (re) => lines.findIndex((l) => l.type === "user" && re.test(text(l.content)));
  const calls = lines.map((l, i) => [l, i]).filter(([l]) => l.type === "assistant" && Array.isArray(l.content) && l.content.some((b) => b.tool_use === "mcp__sous__handoff"));
  const last = calls.at(-1)?.[1] ?? -1;
  process.exit(last > at(/The helper alpha is done/) && last > at(/The helper beta is done/) && at(/The helper alpha is done/) >= 0 && at(/The helper beta is done/) >= 0 ? 0 : 1);' "$READ"
# Whether a handoff call was ever cut, and whether a helper's result reached the starter twice
# (decision 118). Gate 3's first try in gate-3-try-1/ had both.
cut=$(jq -r '.content | if type=="array" then .[] else empty end | .tool_result // empty | if type=="string" then . else (map(.text) | join("")) end | select(test("doesn.t want to take this action"))' "$READ" | wc -l | tr -d ' ')
note "tool calls of the starter that Claude Code cut (\"The user doesn't want to take this action right now\"): $cut"
same "no call of the starter was cut, its handoff included" "$cut" 0
same "each helper's result reached the starter once, by Claude Code's file of the session" \
  "$(grep -c 'The helper alpha is done' "$EVIDENCE/helper-notes.txt") $(grep -c 'The helper beta is done' "$EVIDENCE/helper-notes.txt")" "1 1"
same "the starter made one handoff call, by Claude Code's file of the session" \
  "$(jq -r 'select(.type=="assistant") | .content | if type=="array" then .[] else empty end | select(.tool_use=="mcp__sous__handoff") | .input.message' "$READ" | wc -l | tr -d ' ')" 1

# The same notes in sous's own transcript of the entry (decision 119): the note, a blank line and
# the helper's message, on the line of the message that carried it.
transcript "$STARTER" | jq -r 'select(.role=="user" and (.text|test("The helper (alpha|beta) is done"))) | "--- turn \(.turn)\n\(.text)"' | tee "$EVIDENCE/helper-notes-transcript.txt"
check "sous's transcript holds alpha's note, a blank line, then $ALPHA" \
  node -e 'process.exit(new RegExp("The helper alpha is done\\. (1 of your 2 helpers still works: beta\\.|No helper of yours still works\\.) The message below is from alpha\\.\\n\\n" + process.argv[2]).test(require("fs").readFileSync(process.argv[1], "utf8")) ? 0 : 1)' "$EVIDENCE/helper-notes-transcript.txt" "$ALPHA"
check "sous's transcript holds beta's note, a blank line, then $BETA" \
  node -e 'process.exit(new RegExp("The helper beta is done\\. (1 of your 2 helpers still works: alpha\\.|No helper of yours still works\\.) The message below is from beta\\.\\n\\n" + process.argv[2]).test(require("fs").readFileSync(process.argv[1], "utf8")) ? 0 : 1)' "$EVIDENCE/helper-notes-transcript.txt" "$BETA"
same "sous's transcript holds each helper's note once" \
  "$(grep -c 'The helper alpha is done' "$EVIDENCE/helper-notes-transcript.txt") $(grep -c 'The helper beta is done' "$EVIDENCE/helper-notes-transcript.txt")" "1 1"
same "sous's transcript holds the handoff call that went through, the starter's only one" \
  "$(transcript "$STARTER" | jq -r 'select(.kind=="toolCall" and .toolName=="mcp__sous__handoff") | .text | fromjson | .message')" "$(cat "$(entry_dir "$STARTER")/message.md")"
MESSAGE=$(entry_dir "$STARTER")/message.md
cat "$MESSAGE"; echo
has "the starter's handoff holds alpha's code" "$MESSAGE" "$ALPHA"
has "the starter's handoff holds beta's code" "$MESSAGE" "$BETA"

echo
echo "== the helpers in the run's files"
grep '"kind":"helper"' "$RUN_DIR/events.jsonl" | tee "$EVIDENCE/helper-events.txt"
same "helper events: each started, then each ended, by the entry work.1" \
  "$(jq -r 'select(.kind=="helper") | "\(.entry) \(.name) \(.what)"' "$RUN_DIR/events.jsonl" | sort | tr '\n' ',')" "work.1 alpha ended,work.1 alpha started,work.1 beta ended,work.1 beta started,"
same "the run's state has the two helper frames under work.1" "$(jq -r '.frames | keys | map(select(test("~"))) | join(" ")' "$RUN_DIR/state.json")" "work.1/~alpha work.1/~beta"
for h in alpha beta; do
  code=$ALPHA
  [ $h = beta ] && code=$BETA
  same "the helper $h's entry work.1/~$h/main.1 handed off its code" "$(cat "$(entry_dir "work.1/~$h/main.1")/message.md")" "$code"
  check "the helper $h's folder is helpers/$h in work.1's folder" test -f "$RUN_DIR/steps/work/1/helpers/$h/steps/main/1/entry.json"
done
same "the run's result is the starter's message" "$(jq -r .result <<<"$WAITED")" "$(cat "$MESSAGE")"

finish
