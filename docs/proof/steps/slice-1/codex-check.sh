#!/usr/bin/env bash
# Whether Codex can take a turn now. The brief says its account was at its usage limit until
# 2026-12-28 13:16 local time. One run of one Codex step, on gpt-6-luna at low effort, that hands
# off a word. It passes when the run ends done with that word. When the step's transcript shows
# Codex's usage-limit error, the engine waits for the reset (design 6.3), so the script says so,
# stops the run and fails.
#
# codex-check.log is the run of 2026-12-11, made by an earlier form of this script that only
# waited. The QA agent stopped that run by hand once the transcript showed the limit. The note at
# the end of the log says so.
#
#   bash docs/proof/steps/slice-1/codex-check.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa1/packages/engine/dist/dev.js"}
GATE=codex-check
NAME=codex-check
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

cat >"$PROJECT/.sous/workflows/probe.yaml" <<EOF
name: probe
defaults: { harness: codex, model: $LUNA, effort: $EFFORT }
steps:
  - id: hello
    prompt: Call the tool handoff with the message "CODEX-OK". Do nothing else.
EOF
commit_project init

start_run probe || finish
transcript_file=$RUN_DIR/steps/hello/1/transcript.jsonl
limit=
for _ in $(seq 1 300); do
  [ "$(shown "$RUN")" = running ] || break
  limit=$(jq -r 'select(.kind=="error") | .text' "$transcript_file" 2>/dev/null | grep -i 'usage limit' | head -1)
  [ -n "$limit" ] && break
  sleep 2
done
cp "$transcript_file" "$EVIDENCE/transcript.jsonl" 2>/dev/null
if [ -n "$limit" ]; then
  echo "Codex refused the turn: $limit"
  sous stop "$RUN" >/dev/null
  cp "$RUN_DIR/run.json" "$EVIDENCE/run.json"
  bad "Codex took the turn: it is at its usage limit"
  finish
fi
wait_run "$RUN"
echo "$WAITED"
same "the Codex run ended" "$(jq -r .status <<<"$WAITED")" done
has "the result is the word" <(jq -r .result <<<"$WAITED") CODEX-OK
cp "$RUN_DIR/run.json" "$EVIDENCE/run.json"
finish
