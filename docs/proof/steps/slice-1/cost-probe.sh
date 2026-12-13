#!/usr/bin/env bash
# A probe of Claude Code itself, with no sous: does the cost it reports after a resume hold the
# session's earlier cost? It asks haiku one question, then resumes the same session with a second.
# Anthropic prices a cache read at a tenth of the input price and a cache write at 1.25 or 2 times
# it, so a read costs at most a tenth of a write. When the second call used no more input and
# output than the first, and its cache writes plus a tenth of its extra cache reads are no more
# than the first call's cache writes, its own cost is no more than the first's. If its
# total_cost_usd is higher than the first's anyway, it holds the first call's cost too.
#
#   bash docs/proof/steps/slice-1/cost-probe.sh
set -uo pipefail
CLAUDE=${CLAUDE:-/Users/alexmaggioni/.local/bin/claude}
LOG=$(cd "$(dirname "$0")" && pwd)/cost-probe.log
exec > >(tee "$LOG") 2>&1
echo "cost-probe, $(date '+%Y-%m-%d %H:%M:%S %Z')"
unset CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT SOUS_RUN_ID SOUS_ENTRY SOUS_MEMBER
dir=$(mktemp -d "${TMPDIR:-/tmp}/sous-qa1-cost-probe.XXXXXX")
trap 'rm -rf "$dir"' EXIT
cd "$dir" || exit 1
show='{session_id, total_cost_usd, usage: (.usage | {input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens})}'
"$CLAUDE" -p "Reply with the word ONE and nothing else." --model haiku --output-format json >one.json || exit 1
echo "first call:  $(jq -c "$show" one.json)"
sid=$(jq -r .session_id one.json)
"$CLAUDE" -p "Reply with the word TWO and nothing else." --resume "$sid" --model haiku --output-format json >two.json || exit 1
echo "second call: $(jq -c "$show" two.json)"
jq -s -r '
  (.[0].usage) as $u1 | (.[1].usage) as $u2 |
  ($u2.cache_creation_input_tokens + ([$u2.cache_read_input_tokens - $u1.cache_read_input_tokens, 0] | max) / 10 <= $u1.cache_creation_input_tokens
   and $u2.output_tokens <= $u1.output_tokens and $u2.input_tokens <= $u1.input_tokens) as $cheaper |
  if $cheaper and .[1].total_cost_usd > .[0].total_cost_usd then
    "The second call cost less than the first, and Claude Code reported \(.[1].total_cost_usd) after \(.[0].total_cost_usd): its total after a resume holds the session'"'"'s earlier cost."
  elif $cheaper then "The second call reported no more than the first: no earlier cost in it."
  else "The second call used more tokens than the first, so this probe shows nothing. Run it again." end' one.json two.json
