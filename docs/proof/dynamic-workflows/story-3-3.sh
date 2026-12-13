#!/usr/bin/env bash
# Story 3, gate 3: a Codex lead runs `sous tell` from inside its sandbox. A lead on Codex
# (gpt-6-luna, low) starts one helper on Claude Code (Haiku, low) that writes twelve numbered lines,
# one shell command each, with a pause before each. Once the helper has written two lines, the lead
# sends it an instruction with `sous tell <helper>` from its own shell, while the helper still
# works. The checks read the records: the message reached the helper with `by` naming the lead, the
# helper read it and did what it said, and the lead's Codex rollout says whether the command asked
# to run outside the sandbox (an escalated request) and what Codex's reviewer decided. It runs three
# times, each in a world of its own, and says how many went through. The gate passes when all
# three did.
#
# Each world gives sous and its members a TMPDIR of their own, the folder tmp in the world, as
# ticket 7's walk-through c does. Codex lets a member write its TMPDIR, so the world's sous home lies
# outside what the Codex lead may write without asking, as ~/.sous does.
#
# LEAD_PROGRAM picks the lead's program: codex (the default, the gate's own form) or claude, which
# runs the same steps with a lead on Claude Code (Sonnet, low) to check the script itself; that form
# proves nothing about Codex. ATTEMPTS sets how many runs (3 by default).
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-3.sh
#   LEAD_PROGRAM=claude ATTEMPTS=1 bash docs/proof/dynamic-workflows/story-3-3.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins. Output goes to
# the terminal and to docs/proof/dynamic-workflows/story-3-3/<program>-lead/run.log. It exits 0 when every check
# passed, 1 when a check failed, and 2 when the Codex account's usage limit stopped the lead's first
# turn (blocked: sous holds the run for the reset, and the script stops it).

LEAD_PROGRAM="${LEAD_PROGRAM:-codex}"
ATTEMPTS="${ATTEMPTS:-3}"

set -uo pipefail
STORY=3
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
case "$LEAD_PROGRAM" in codex | claude) ;; *) echo "LEAD_PROGRAM must be codex or claude"; exit 2 ;; esac

# As begin in world.sh does, but each form keeps its evidence in a folder of its own,
# story-3-3/<program>-lead/, so one form's run leaves the other's, and the probe, in place.
GATE=3
OUT="$PROOF/story-3-3/$LEAD_PROGRAM-lead"
rm -rf "$OUT"; mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap drop_worlds EXIT
echo "# story 3, gate 3, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"
CHECK3="$PROOF/check-3.mjs"
ORIG_TMPDIR="${TMPDIR:-/tmp}"
BLOCKED=0
THROUGH=0
echo "# the lead runs on $LEAD_PROGRAM; $ATTEMPTS attempt(s)" | tee -a "$LOG"

case "$LEAD_PROGRAM" in
  codex) LEAD_SET=(--set harness=codex --set "model=$LUNA" --set effort=low) ;;
  claude) LEAD_SET=(--set harness=claude --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT") ;;
esac

TASK='Write 12 numbered lines to the file lines.txt in your current folder, one line per shell command and one command per tool call: for each N from 1 to 12, run sleep 3; echo "line N" >> lines.txt as its own command, and wait for it before the next. Do not put two lines in one command and do not write a script. A message may reach you while you work: do what it says. After the last line, hand to done with how many lines lines.txt has.'
TOLD='After line 12, also write the line EXTRA-TOLD as the last line of lines.txt.'

world() {
  export TMPDIR="$ORIG_TMPDIR"
  new_world
  mkdir -p "$W/tmp"
  export TMPDIR="$W/tmp"
  cat > "$P/wait-lines.sh" <<'EOF'
#!/bin/sh
# Waits until the file $1 has at least $2 lines, for two minutes at most.
i=0
while [ "$(cat "$1" 2>/dev/null | wc -l | tr -d ' ')" -lt "$2" ]; do
  i=$((i + 1)); [ "$i" -gt 120 ] && { echo "$1 has fewer than $2 lines after two minutes"; exit 1; }
  sleep 1
done
echo "$1 has $2 lines or more"
EOF
  chmod +x "$P/wait-lines.sh"
  git -C "$P" add wait-lines.sh && git -C "$P" commit -q -m "Add wait-lines.sh"
}

# Starts the lead hands-off and returns at once, with its run id in $RUN. start_lead in world.sh
# sets Sonnet, which a Codex lead cannot take, so this calls sous run itself.
start() {
  call run --json --hands-off "${LEAD_SET[@]}" "You lead a small job with one helper. Do these steps in order.
1. Start one helper with your sous tool start: name \"counter\", set [\"harness=claude\", \"model=haiku\", \"effort=low\"], a why of one line, and this prompt, word for word: $TASK
2. Run ./wait-lines.sh lines.txt 2 in your shell. It returns once the helper has written two lines.
3. Then, while the helper still works, send it this instruction from your shell, with the run id that start's reply gave: sous tell <the helper's run id> \"$TOLD\"
4. End your turn without a handoff, to wait for the helper's result. Call no handoff before step 5, since a handoff to done ends the run and stops the helper.
5. When the helper's result comes, hand to done with one line that says what sous tell printed."
  RUN=$("$NODE" -e 'try{console.log(JSON.parse(process.argv[1]).id)}catch{}' "$OUT_")
  [ -n "$RUN" ] || { echo "     no run id in the output"; return 1; }
  echo "     run $RUN"
  want_code 0
}

# What the lead's run shows: a helper started, a usage limit, or an end.
first_news() { "$NODE" -e '
  const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  process.exit((r.helpers ?? []).length > 0 || r.limit || ["done", "failed", "stopped"].includes(r.status) ? 0 : 1);' "$H/runs/$RUN/run.json"; }

attempt() {
  local n=$1 dir="$OUT/attempt-$n"
  mkdir -p "$dir"
  world || return 1
  start || return 1
  until_ 300 "the lead started its helper, hit a usage limit, or ended" first_news || true
  local limit
  limit=$(record "$RUN" 'r.limit ?? ""')
  if [ -n "$limit" ] && [ "$limit" != '""' ]; then
    echo "     BLOCKED: the lead's run $RUN waits for the usage limit: $limit"
    call status "$RUN"
    printf '%s\n' "$OUT_" | redact > "$dir/status.txt"
    keep_records "$dir/records" "$RUN"
    call stop "$RUN"
    printf '%s\n%s\n' "$OUT_" "$ERR_" | redact > "$dir/stop.txt"
    BLOCKED=1
    return 2
  fi
  call wait "$RUN" --timeout 600 --json
  printf 'exit %s\n%s\n%s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$dir/wait.txt"
  local folder
  folder=$(record "$RUN" r.folder)
  [ -f "$folder/lines.txt" ] && cp "$folder/lines.txt" "$dir/lines.txt"
  keep_records "$dir/records" "$RUN"
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$dir/tree.txt"
  local out code
  out=$("$NODE" "$CHECK3" tell "$H" "$W" "$STARTED_AT" "$RUN" "$LEAD_PROGRAM" "$dir" 2>&1)
  code=$?
  printf '%s\n' "$out" | redact
  printf '%s\n' "$out" | redact > "$dir/check.txt"
  if printf '%s\n' "$out" | grep -q '^WENT_THROUGH=yes'; then
    THROUGH=$((THROUGH + 1))
    GOOD_W=$W; GOOD_H=$H; GOOD_RUN=$RUN; GOOD_DIR=$dir; GOOD_STARTED=$STARTED_AT
  fi
  return $code
}

for n in $(seq 1 "$ATTEMPTS"); do
  step "attempt $n: a $LEAD_PROGRAM lead starts a Haiku helper and sends it sous tell from its shell while it works" attempt "$n"
  [ "$BLOCKED" = 1 ] && break
done

if [ "$BLOCKED" = 1 ]; then
  echo "story 3, gate 3: BLOCKED by the Codex account's usage limit, see ${LOG#"$ROOT"/}" | tee -a "$LOG"
  exit 2
fi

# Breaks a copy of the records of an attempt that went through, three ways, and wants the check to
# fail on each: the message's by names another member, the helper's read line is gone, and
# lines.txt lacks the line the message asked for.
could_fail() {
  [ -n "${GOOD_RUN:-}" ] || { echo "     no attempt went through, so there are no good records to break"; return 1; }
  local B="$GOOD_W/broken" helper kind out code want all=0
  helper=$("$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).helpers[0].id)' "$GOOD_H/runs/$GOOD_RUN/run.json")
  : > "$OUT/could-fail.txt"
  for kind in by read extra; do
    rm -rf "$B"; mkdir -p "$B/home/runs" "$B/dir"
    cp -R "$GOOD_H/runs/$GOOD_RUN" "$GOOD_H/runs/$helper" "$B/home/runs/"
    cp "$GOOD_DIR/lines.txt" "$B/dir/lines.txt"
    "$NODE" -e '
      const fs = require("fs");
      const [kind, file, lead, linesFile] = process.argv.slice(1);
      const ls = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse);
      const told = ls.find((l) => "seq" in l && l.by?.run === lead);
      let out = ls;
      if (kind === "by") told.by.member = "person";
      if (kind === "read") out = ls.filter((l) => l.read !== told.seq);
      fs.writeFileSync(file, out.map((l) => JSON.stringify(l)).join("\n") + "\n");
      if (kind === "extra") fs.writeFileSync(linesFile, fs.readFileSync(linesFile, "utf8").split("\n").filter((l) => !l.includes("EXTRA-TOLD")).join("\n"));' \
      "$kind" "$B/home/runs/$helper/messages.jsonl" "$GOOD_RUN" "$B/dir/lines.txt"
    out=$("$NODE" "$CHECK3" tell "$B/home" "$GOOD_W" "$GOOD_STARTED" "$GOOD_RUN" "$LEAD_PROGRAM" "$B/dir" 2>&1)
    code=$?
    case $kind in
      by) want="FAIL the helper's thread has 0 message(s) whose by names agent of run" ;;
      read) want="FAIL the helper read it" ;;
      extra) want="FAIL the helper did what the message said" ;;
    esac
    { echo "\$ node check-3.mjs tell ... <the records with the break: $kind>"; printf '%s\n' "$out"; echo "exit $code"; echo; } | sed "s#$GOOD_W#<world>#g" | redact >> "$OUT/could-fail.txt"
    echo "     break $kind: the check exited $code; its FAIL lines:"
    printf '%s\n' "$out" | grep FAIL | sed "s#$GOOD_W#<world>#g" | redact
    if [ "$code" = 1 ] && printf '%s\n' "$out" | grep -qF "$want" && printf '%s\n' "$out" | grep -q '^WENT_THROUGH=no'; then :; else echo "     WANT exit 1, WENT_THROUGH=no and: $want"; all=1; fi
  done
  return $all
}
step "the check fails on records where the message names another sender, was not read, or was not done" could_fail

went() { echo "     $THROUGH of $ATTEMPTS attempts went through"; [ "$THROUGH" = "$ATTEMPTS" ]; }
step "every attempt's sous tell went through" went

finish
