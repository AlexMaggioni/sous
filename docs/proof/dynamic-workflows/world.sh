# A world for the live story scripts of dynamic workflows, sourced by each story-<s>-<n>.sh. A story
# script sets STORY before it sources this file; story 1's scripts leave it unset, which means 1.
#
# It runs the built sous (packages/cli/dist/cli.js) on the real Claude Code and Codex, with the
# person's own logins: HOME, CLAUDE_CONFIG_DIR and CODEX_HOME stay as the caller has them, as
# packages/cli/test/live/world.ts does. Each world is a new temporary folder that holds a scratch
# git project with one commit, a SOUS_HOME of its own (so nothing reaches ~/.sous), and a bin folder
# whose `sous` runs the built cli, first on the PATH, so a member's shell calls the same sous.
#
# The repository is $CODE when the runner sets it, else the folder three levels up.

ROOT="${CODE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"
CLI="$ROOT/packages/cli/dist/cli.js"
NODE="$(command -v node)"
PROOF="$ROOT/docs/proof/dynamic-workflows"
CHECK="$PROOF/check.mjs"
WORLDS=()

# The models the leads and helpers may use, as the build's rules say.
LEAD_MODEL=sonnet
LEAD_EFFORT=low
LUNA=gpt-6-luna

# The markers of a Claude Code session or a sous member, which a person's own shell does not have.
DROPPED=(CLAUDECODE CLAUDE_CODE_SESSION_ID CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_CHILD_SESSION
  CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_MESSAGING_SOCKET
  CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_EXECPATH SOUS_HOME
  SOUS_MEMBER SOUS_RUN_ID NODE_TEST_CONTEXT)

# A new world in $W, with the project in $P and the sous home in $H.
new_world() {
  W=$(mktemp -d "${TMPDIR:-/tmp}/sous-dw-proof.XXXXXX")
  W=$(cd "$W" && pwd -P)
  WORLDS+=("$W")
  P="$W/project"; H="$W/sous"
  mkdir -p "$H" "$P" "$W/bin" "$W/out"
  git -C "$P" init -q -b main
  git -C "$P" config user.name Proof
  git -C "$P" config user.email proof@example.com
  printf 'A scratch project for the sous proofs.\n' > "$P/README.md"
  git -C "$P" add README.md
  git -C "$P" commit -q -m "First commit"
  # Workflows and agents stay out of the project's changes.
  printf '.sous/\n.claude/\n.codex/\n' > "$P/.git/info/exclude"
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE" "$CLI" > "$W/bin/sous"
  chmod +x "$W/bin/sous"
  STARTED_AT=$(date +%s)
  echo "   world: $W"
}

# Stops each run's worker and its process group, then removes every world this script made, unless
# KEEP_WORLD is set.
drop_worlds() {
  local w f pid
  for w in ${WORLDS[@]+"${WORLDS[@]}"}; do
    for f in "$w"/sous/runs/*/run.json; do
      [ -f "$f" ] || continue
      pid=$("$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(r.pid&&!["done","failed","stopped"].includes(r.status))console.log(r.pid)' "$f" 2>/dev/null)
      [ -n "$pid" ] && { kill -TERM -- "-$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null; }
    done
    [ -z "${KEEP_WORLD:-}" ] && rm -rf "$w"
  done
  return 0
}

# Runs a command in the folder $1 as the person's shell does: the caller's environment without the
# session markers, with the world's sous home and bin folder.
in_dir() {
  local dir=$1; shift
  local unset=() name
  for name in "${DROPPED[@]}"; do unset+=(-u "$name"); done
  (cd "$dir" && env "${unset[@]}" SOUS_HOME="$H" PATH="$W/bin:$PATH" "$@")
}

# The last call's exit code, stdout and stderr.
CODE_=0; OUT_=""; ERR_=""

# call <args...>: runs `sous <args>` in the project as the person, and logs what ran and what came
# back. LINES_ sets how many stdout lines go to the log (40 by default).
call() {
  in_dir "$P" sous "$@" > "$W/out/stdout" 2> "$W/out/stderr"
  CODE_=$?
  OUT_=$(cat "$W/out/stdout"); ERR_=$(cat "$W/out/stderr")
  echo "   \$ sous $*" | redact
  echo "     exit $CODE_"
  [ -n "$OUT_" ] && [ "${LINES_:-40}" -gt 0 ] && echo "$OUT_" | head -n "${LINES_:-40}" | redact | sed 's/^/     stdout: /'
  [ -n "$ERR_" ] && echo "$ERR_" | head -n 20 | redact | sed 's/^/     stderr: /'
  return 0
}

# Cuts paths inside the person's real home, other than the repository, and the login name, as in
# the owner column of ls -l, from text on stdin.
redact() {
  local root_esc home_esc
  root_esc=$(printf '%s' "$ROOT" | sed 's/[.[\*^$/]/\\&/g')
  home_esc=$(printf '%s' "$HOME" | sed 's/[.[\*^$/]/\\&/g')
  sed -E -e "s/$root_esc/<repo>/g" -e "s/$home_esc\/[^\" ,)]*/<a path in the real home, cut>/g" -e "s/$home_esc/<the real home>/g" -e "s/$(id -un)/<user>/g"
}

# want_code <code>: the last call exited with this code.
want_code() { [ "$CODE_" = "$1" ] || { echo "     WANT exit $1, got $CODE_"; return 1; }; }

# The run id in the last call's JSON output.
last_run() { "$NODE" -e 'console.log(JSON.parse(process.argv[1]).id)' "$OUT_"; }

# lead <seconds> <sous run args...>: runs a lead with sous run --wait --json on Sonnet, and sets RUN.
# The run works hands-off, so no question stops it to wait for a person.
lead() {
  local secs=$1; shift
  call run --wait --json --timeout "$secs" --hands-off --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT" "$@"
  RUN=$("$NODE" -e 'try{console.log(JSON.parse(process.argv[1]).id)}catch{}' "$OUT_")
  [ -n "$RUN" ] || { echo "     no run id in the output"; return 1; }
  echo "     run $RUN"
  want_code 0
}

# check <what> [args...]: runs one check of check.mjs on the world, which prints what it read.
check() { "$NODE" "$CHECK" "$1" "$H" "$W" "$STARTED_AT" "${@:2}" 2>&1 | redact; return "${PIPESTATUS[0]}"; }

# check2 <check> [args...]: one check of story 2's check-2.mjs, as check runs one of check.mjs.
check2() { "$NODE" "$PROOF/check-2.mjs" "$1" "$H" "$W" "$STARTED_AT" "${@:2}" 2>&1 | redact; return "${PIPESTATUS[0]}"; }

# start_lead [run options...] <prompt>: starts a lead on Sonnet at low effort and returns at once,
# with its run id in $RUN. Unlike lead, it waits for nothing and adds no --hands-off of its own.
start_lead() {
  call run --json --set "model=$LEAD_MODEL" --set "effort=$LEAD_EFFORT" "$@"
  RUN=$("$NODE" -e 'try{console.log(JSON.parse(process.argv[1]).id)}catch{}' "$OUT_")
  [ -n "$RUN" ] || { echo "     no run id in the output"; return 1; }
  echo "     run $RUN"
  want_code 0
}

# Saves the run's records and transcripts, each helper's too, under $1, with home paths cut.
keep_records() {
  local out=$1 id=$2 dir f
  for dir in $("$NODE" "$CHECK" tree "$H" "$W" 0 "$id"); do
    mkdir -p "$out/$dir"
    for f in run.json messages.jsonl members.json; do
      [ -f "$H/runs/$dir/$f" ] && redact < "$H/runs/$dir/$f" > "$out/$dir/$f"
    done
    if [ -d "$H/runs/$dir/transcripts" ]; then
      mkdir -p "$out/$dir/transcripts"
      for f in "$H/runs/$dir/transcripts"/*.jsonl; do [ -f "$f" ] && redact < "$f" > "$out/$dir/transcripts/$(basename "$f")"; done
    fi
  done
}

# begin <n>: the gate's folder for its evidence, its log, and the step counter.
STORY="${STORY:-1}"
begin() {
  GATE=$1
  OUT="$PROOF/story-$STORY-$GATE"
  rm -rf "$OUT"; mkdir -p "$OUT"
  LOG="$OUT/run.log"
  : > "$LOG"
  failed=0
  trap drop_worlds EXIT
  echo "# story $STORY, gate $GATE, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"
}

# step <name> <function>: runs a step, with what it printed in the log.
step() {
  local name="$1"; shift
  echo "== $name" | tee -a "$LOG"
  if "$@" >>"$LOG" 2>&1; then
    echo "   ok" | tee -a "$LOG"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG"
    failed=1
  fi
}

# finish: says whether every step passed, and exits with it.
finish() {
  if [ "$failed" = 0 ]; then echo "story $STORY, gate $GATE: all steps passed" | tee -a "$LOG"; else echo "story $STORY, gate $GATE: FAILED, see ${LOG#"$ROOT"/}" | tee -a "$LOG"; fi
  exit $failed
}

# until_ <seconds> <what> <command...>: runs the command every two seconds until it succeeds, for
# the seconds given at most.
until_() {
  local secs=$1 what=$2; shift 2
  local end=$(( $(date +%s) + secs ))
  while ! "$@" >/dev/null 2>&1; do
    [ "$(date +%s)" -ge "$end" ] && { echo "     waited $secs seconds for $what"; return 1; }
    sleep 2
  done
  echo "     $what, after $(( secs - (end - $(date +%s)) )) seconds"
}

# A value of a run's record, by a JS expression on r.
record() { "$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(typeof eval(process.argv[2])==="string"?eval(process.argv[2]):JSON.stringify(eval(process.argv[2])))' "$H/runs/$1/run.json" "$2"; }
