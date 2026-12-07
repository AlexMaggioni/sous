# A home of its own for the gate scripts of the schedules feature, sourced by each gate-NN.sh.
# It drives the built sous (packages/cli/dist/cli.js) on the fake claude and codex of test/fakes,
# with a new SOUS_HOME, HOME and login folders under the temporary folder, so nothing it runs reads
# or writes the real home. Each world is a git project, a sous home whose config.json points at the
# fakes, a bin folder with a `sous` that runs the built cli (first on the PATH, so a member's shell
# calls the same sous), and the fakes' rules and log.
#
# The repository is $CODE when the runner sets it, else the folder three levels up.

ROOT="${CODE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)}"
CLI="$ROOT/packages/cli/dist/cli.js"
NODE="$(command -v node)"
WORLDS=()

# A new world in $W. The project has one commit, and its .sous/ stays out of git.
new_world() {
  W=$(mktemp -d "${TMPDIR:-/tmp}/sous-proof.XXXXXX")
  W=$(cd "$W" && pwd -P)
  WORLDS+=("$W")
  mkdir -p "$W/home" "$W/sous" "$W/project" "$W/bin" "$W/out"
  printf '{"claudePath":"%s","codexPath":"%s"}\n' "$ROOT/test/fakes/claude" "$ROOT/test/fakes/codex" > "$W/sous/config.json"
  git -C "$W/project" init -q -b main
  git -C "$W/project" -c user.name=Proof -c user.email=proof@example.com commit -q --allow-empty -m "First commit"
  printf '.sous/\n.claude/\n.codex/\n' > "$W/project/.git/info/exclude"
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE" "$CLI" > "$W/bin/sous"
  chmod +x "$W/bin/sous"
  echo '[]' > "$W/rules.json"
}

# Removes every world this script made.
drop_worlds() { local w; for w in ${WORLDS[@]+"${WORLDS[@]}"}; do rm -rf "$w"; done; }

# The fakes' rules, as JSON on stdin.
rules() { cat > "$W/rules.json"; }

# A workflow of the project, .sous/workflows/<name>.md, from stdin.
workflow() { mkdir -p "$W/project/.sous/workflows"; cat > "$W/project/.sous/workflows/$1.md"; }

# A Codex agent file, .codex/agents/<name>.toml.
codex_agent() { mkdir -p "$W/project/.codex/agents"; printf 'name = "%s"\nmodel = "fake"\ndeveloper_instructions = "You are %s."\n' "$1" "$1" > "$W/project/.codex/agents/$1.toml"; }

# Runs a command in the world's project with a clean environment: no SOUS_MEMBER, no SOUS_RUN_ID,
# no Claude or Codex session markers, and the world's homes. When WORLD_TZ is set, the command runs
# in that zone, else in the machine's own.
S() {
  local tz=()
  [ -n "${WORLD_TZ:-}" ] && tz=(TZ="$WORLD_TZ")
  (cd "$W/project" && env -i PATH="$W/bin:$PATH" HOME="$W/home" TMPDIR="${TMPDIR:-/tmp}" USER="${USER:-proof}" LANG=C.UTF-8 \
    SOUS_HOME="$W/sous" CLAUDE_CONFIG_DIR="$W/home/.claude" CODEX_HOME="$W/home/.codex" XDG_CONFIG_HOME="$W/home/.config" \
    FAKE_LOG="$W/fake.log" FAKE_RULES="$W/rules.json" ${tz[@]+"${tz[@]}"} "$@")
}

# The last call's exit code, stdout and stderr.
CODE_=0; OUT_=""; ERR_=""

# call <args...>: runs `sous <args>` as the person, and prints what it ran and what came back.
call() { as_env "" "" "$@"; }

# as <member> <run> <args...>: runs `sous <args>` with SOUS_MEMBER and SOUS_RUN_ID set, as a
# member's process has them.
as() { local m=$1 r=$2; shift 2; as_env "$m" "$r" "$@"; }

as_env() {
  local m=$1 r=$2; shift 2
  local marker=()
  [ -n "$m" ] && marker=(SOUS_MEMBER="$m" SOUS_RUN_ID="$r")
  S env ${marker[@]+"${marker[@]}"} sous "$@" > "$W/out/stdout" 2> "$W/out/stderr"
  CODE_=$?
  OUT_=$(cat "$W/out/stdout"); ERR_=$(cat "$W/out/stderr")
  echo "   \$ ${marker[*]+${marker[*]} }sous $*"
  echo "     exit $CODE_"
  [ -n "$OUT_" ] && echo "$OUT_" | head -n 6 | sed 's/^/     stdout: /'
  [ -n "$ERR_" ] && echo "$ERR_" | sed 's/^/     stderr: /'
  return 0
}

# want_code <code>: the last call exited with this code.
want_code() { [ "$CODE_" = "$1" ] || { echo "     WANT exit $1, got $CODE_"; return 1; }; }

# want_err <text>: the last call's stderr is exactly this line.
want_err() { [ "$ERR_" = "$1" ] || { echo "     WANT stderr: $1"; return 1; }; }

# The run id in the last call's JSON output, as `sous run --json` prints it.
last_run() { "$NODE" -e 'console.log(JSON.parse(process.argv[1]).id)' "$OUT_"; }

# The notes from sous itself in a run's thread, one per line.
notes() { "$NODE" -e 'const fs=require("fs");for(const l of fs.readFileSync(process.argv[1],"utf8").split("\n"))if(l){const i=JSON.parse(l);if("note" in i)console.log(i.note)}' "$W/sous/runs/$1/messages.jsonl"; }

# has_note <run> <text>: the run's thread has this note.
has_note() {
  if notes "$1" | grep -qxF -- "$2"; then echo "     note in run $1: $2"; else echo "     WANT note in run $1: $2"; notes "$1" | sed 's/^/     has: /'; return 1; fi
}

# no_refusal_note <run>: no note in the run says a member was refused.
no_refusal_note() {
  local found; found=$(notes "$1" | grep -F "which its sous: line does not allow")
  if [ -z "$found" ]; then echo "     no refusal note in run $1"; else echo "     UNWANTED note in run $1: $found"; return 1; fi
}

# A value of a run's record, by a JS expression on r.
record() { "$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(JSON.stringify(eval(process.argv[2])))' "$W/sous/runs/$1/run.json" "$2"; }

# The round on a fake clock, for gates 5 to 9. Times are in milliseconds since 1970, in UTC.
HOUR=3600000
MINUTE=60000

# iso <ms>: the time as toISOString writes it.
iso() { "$NODE" -e 'console.log(new Date(+process.argv[1]).toISOString())' "$1"; }

# A value of the world's schedule-state.json, by a JS expression on s (the file) and e (the entry of
# the workflow named by the first arg).
entry() { "$NODE" -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const e=s.schedules.find(x=>x.workflow===process.argv[2]);console.log(JSON.stringify(eval(process.argv[3])))' "$W/sous/schedule-state.json" "$1" "$2"; }

# handled <workflow>: the entry's handled, in milliseconds. `sous schedule on` stamps it from the
# real clock, so each round's time is worked out from it.
handled() { entry "$1" 'Date.parse(e.handled)'; }

# next_step <ms> <step>: the start of the next step after ms, such as the next hour. In a zone of
# whole hours it is also the next local one.
next_step() { echo $(( ($1 / $2 + 1) * $2 )); }

# round <ms>: runs `sous _round --at <ms as ISO>`, and sets FIRED to the ids it printed, one per
# line. It fails unless the round exits 0 with nothing on stderr.
FIRED=""
round() {
  call _round --at "$(iso "$1")"
  FIRED=$OUT_
  want_code 0 || return 1
  [ -z "$ERR_" ] || { echo "     WANT no stderr"; return 1; }
}

# fired_count: how many ids the last round printed.
fired_count() { printf '%s' "$FIRED" | grep -c .; }

# The ids of the runs in the world's home, one per line.
runs_in_home() { ls "$W/sous/runs" 2>/dev/null | sort; }

# want_runs <ids...>: the home holds exactly these runs.
want_runs() {
  local want got; want=$(printf '%s\n' "$@" | grep . | sort); got=$(runs_in_home)
  if [ "$got" = "$want" ]; then echo "     runs in the home: $(echo $got)"; else echo "     WANT runs in the home: $(echo $want)"; echo "     got: $(echo $got)"; return 1; fi
}

# want_file <path> <text>: the file holds exactly this text, after trimming the last newline.
want_file() {
  local got; got=$(cat "$1" 2>/dev/null)
  if [ "$got" = "$2" ]; then echo "     $(basename "$1"): $got"; else echo "     WANT $(basename "$1"): $2"; echo "     got: $got"; return 1; fi
}
