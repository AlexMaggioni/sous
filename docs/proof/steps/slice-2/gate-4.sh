#!/usr/bin/env bash
# Gate 4: a step entered twice keeps both versions of its artifact.
#
# The agent step draft saves draft.md with the line "draft of entry N", N from its message's line
# "This is entry N". The script step gate after it prints the files it got in SOUS_FILES and the
# SHA-256 of each, then fails at its first entry and passes at its second. It prints no content,
# so draft.2's message does not show draft.1's line. Its on_fail goes back to draft, so draft runs
# twice. The proof is in the run's folder: steps/draft/1/out/draft.md and
# steps/draft/2/out/draft.md each hold their own entry's line, the run's result lists both, and
# each entry of gate read the version of the entry just before it.
#
# H is draft's harness, Claude Code by default.
#
#   bash docs/proof/steps/slice-2/gate-4.sh
#   H=codex bash docs/proof/steps/slice-2/gate-4.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa2/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=4
if [ "$H" != claude ]; then NAME=gate-4-$H; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

cat >"$PROJECT/.sous/workflows/twice.yaml" <<EOF
name: twice
steps:
  - id: draft
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    outputs:
      draft.md: The one line "draft of entry N".
    prompt: |
      Save draft.md in the folder this message names, with the one line "draft of entry N", where N is the entry number of this step from the line "This is entry N" of this message. Then call the tool handoff with the message "Saved the draft." Do nothing else.
  - id: gate
    run: |
      printf '%s\n' "\$SOUS_FILES"
      cut -f2 <<<"\$SOUS_FILES" | while read -r path; do echo "sha: \$(shasum -a 256 <"\$path" | cut -d' ' -f1)"; done
      [ "\${SOUS_ENTRY##*.}" -ge 2 ]
    on_fail: draft
EOF
commit_project twice
cp "$PROJECT/.sous/workflows/twice.yaml" "$EVIDENCE/"

check "sous check passes the workflow" sous check twice
start_run twice || finish
wait_run "$RUN"
keep_run run
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0
same "the entries, in order" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | tr '\n' ' ')" "draft.1 gate.1 draft.2 gate.2 "

# Both versions are in the run's folder, each with its own entry's line.
for n in 1 2; do
  f=$RUN_DIR/steps/draft/$n/out/draft.md
  same "draft.$n's draft.md" "$(tr -d '\r' <"$f" 2>/dev/null | sed '/^$/d' | tr -d '"')" "draft of entry $n"
done
check "the two versions differ" test "$(cat "$RUN_DIR/steps/draft/1/out/draft.md" 2>/dev/null)" != "$(cat "$RUN_DIR/steps/draft/2/out/draft.md" 2>/dev/null)"

# The run's result lists both versions, by entry, with their paths and sizes.
jq -c '.artifacts[]' <<<"$WAITED"
same "the run's artifacts" "$(jq -r '.artifacts[] | .entry + " " + .file + " " + .path' <<<"$WAITED" | tr '\n' '|')" "draft.1 draft.md $RUN_DIR/steps/draft/1/out/draft.md|draft.2 draft.md $RUN_DIR/steps/draft/2/out/draft.md|"
for n in 1 2; do
  same "draft.$n's bytes in the result" "$(jq -r --arg e "draft.$n" '.artifacts[] | select(.entry==$e) | .bytes' <<<"$WAITED")" "$(wc -c <"$RUN_DIR/steps/draft/$n/out/draft.md" | tr -d ' ')"
done

# Each entry of gate got the version of the draft entry just before it.
for n in 1 2; do
  s=$RUN_DIR/steps/gate/$n/scripts.jsonl
  jq -c '{phase, code, output}' "$s"
  has "gate.$n got draft.$n's path" <(jq -r .output "$s") "draft.md"$'\t'"$RUN_DIR/steps/draft/$n/out/draft.md"
  has "gate.$n read draft.$n's content" <(jq -r .output "$s") "sha: $(shasum -a 256 <"$RUN_DIR/steps/draft/$n/out/draft.md" | cut -d' ' -f1)"
done
same "gate's exit codes" "$(cat "$RUN_DIR"/steps/gate/{1,2}/scripts.jsonl | jq -r .code | tr '\n' ' ')" "1 0 "

# draft.2's message names the output folder of its own entry, not draft.1's.
has "draft.2 saves in its own output folder" "$RUN_DIR/steps/draft/2/input.md" ".sous/out/$RUN/draft.2"

finish
