#!/usr/bin/env bash
# Gate 8: in an empty git project, `sous2 doctor` passes, `sous2 init` then `sous2 run ticket`
# start a run, and the time from installing the packed sous to the first step at work is under ten
# minutes.
#
# Before the clock starts, `pnpm pack` packs the four packages (sdk, harnesses, engine, cli2) of
# this checkout, which builds nothing, and the project is made: a folder with `git init` and
# nothing else, no file and no commit. The clock starts with the install: `npm install --global`
# of the four tarballs into an empty prefix folder of the world, with an empty npm cache, so every
# outside dependency comes from the registry as on a fresh machine. Then, timed one by one, as the
# README's Get started says and as doctor asks: `sous2 skill install`, `sous2 doctor`, `sous2 init`,
# `sous2 run ticket --ticket ...`, and the wait until the first step is at work, which is the first
# line the agent of plan.1 wrote in its transcript. The run is on haiku at low effort with
# `--set model=haiku --set effort=low`, as the owner's rule for live runs says, since ticket.yaml
# says sonnet. The script then waits for plan.1 to end at the approval, and stops the run.
#
# `sous2 skill install` writes the skill sous2 into the skills folder of CLAUDE_CONFIG_DIR (else
# ~/.claude) and into ~/.agents/skills, the
# machine's real ones, since doctor reads them there. The script removes it at the end with
# `sous2 skill uninstall` when no sous2 skill was there before, and leaves it otherwise.
#
# SOUS is the command after the install, found on the PATH in the install's bin folder.
# BAR_S, 600 by default, is the bar in seconds. BAR_S=1 SUFFIX=-bar-1 shows that the check can fail.
#
#   bash docs/proof/steps/slice-3/gate-8.sh
SOUS=${SOUS:-sous2}
GATE=8
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
REPO=$(cd "$PROOF_DIR/../../../.." && pwd)
BAR_S=${BAR_S:-600}
note "the bar: $BAR_S seconds"

PREFIX=$WORLD/global
export PATH="$PREFIX/bin:$PATH"
check "no sous2 on the PATH before the install" bash -c '! command -v sous2'

# The packed sous, made before the clock starts.
PACKS=$WORLD/packs
mkdir -p "$PACKS"
for package in sdk harnesses engine cli2; do
  (cd "$REPO/packages/$package" && pnpm pack --pack-destination "$PACKS" >/dev/null) || bad "pnpm pack of $package"
done
ls -l "$PACKS" | sed 's/^/     /'
same "four tarballs" "$(ls "$PACKS"/*.tgz | wc -l | tr -d ' ')" 4
same "the packed cli2 depends on the packed engine and sdk by version" "$(tar xzf "$PACKS/sous-run-cli2-0.2.0.tgz" -O package/package.json | jq -c .dependencies)" '{"@sous-run/engine":"0.2.0","@sous-run/sdk":"0.2.0"}'

# The empty git project: git init, nothing else.
rm -rf "$PROJECT"
mkdir -p "$PROJECT"
git -C "$PROJECT" init -q -b main
same "the project holds only .git" "$(ls -A "$PROJECT" | tr '\n' ' ')" ".git "
same "the project has no commit" "$(git -C "$PROJECT" rev-parse -q --verify HEAD || echo none)" none

SKILL_BEFORE=no
CLAUDE_SKILLS=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills
if [ -e "$CLAUDE_SKILLS/sous2" ] || [ -e "$HOME/.agents/skills/sous2" ]; then SKILL_BEFORE=yes; fi
note "a sous2 skill in the real skills folders before: $SKILL_BEFORE"
remove_skill() {
  if [ "$SKILL_BEFORE" = no ] && command -v sous2 >/dev/null; then
    sous2 skill uninstall | sed 's/^/     /'
  fi
}
trap 'remove_skill; cleanup' EXIT

now() { node -e 'console.log(Date.now())'; }
T0=$(now)
LAST=$T0
TIMES=()
# lap <step>: records the time of the step that just ended, and the time since the install started.
lap() {
  local at
  at=$(now)
  TIMES+=("$(printf '%-34s %7.1f s   (%6.1f s from the start)' "$1" "$(bc <<<"scale=1; ($at - $LAST) / 1000")" "$(bc <<<"scale=1; ($at - $T0) / 1000")")")
  note "${TIMES[${#TIMES[@]}-1]}"
  LAST=$at
}

echo
echo "The clock starts: npm install --global of the packed sous"
npm install --global --prefix "$PREFIX" --cache "$WORLD/npm-cache" --no-audit --no-fund "$PACKS"/sous-run-*.tgz >"$WORLD/npm.out" 2>&1
code=$?
lap "npm install --global"
tail -3 "$WORLD/npm.out" | sed 's/^/     /'
cp "$WORLD/npm.out" "$EVIDENCE/npm-install.txt"
same "npm install exits 0" "$code" 0
same "sous2 is the installed one" "$(command -v sous2)" "$PREFIX/bin/sous2"
same "the installed packages are folders, none a link" "$(find "$PREFIX/lib/node_modules/@sous-run" -maxdepth 1 -mindepth 1 -type l | wc -l | tr -d ' ')" 0
same "the install holds no link into the checkout" "$(find "$PREFIX" -type l -exec readlink {} \; | grep -c "$REPO")" 0
same "sous2 runs from the install, not the checkout" "$(node -e "console.log(require('fs').realpathSync(process.argv[1]))" "$(command -v sous2)")" "$(cd "$PREFIX/lib/node_modules/@sous-run/cli2/dist" && pwd -P)/cli.js"

echo
echo "sous2 skill install, as the README's Get started says:"
(cd "$PROJECT" && sous2 skill install) >"$WORLD/skill.out" 2>&1
code=$?
lap "sous2 skill install"
sed 's/^/     /' "$WORLD/skill.out"
same "sous2 skill install exits 0" "$code" 0

echo
echo "sous2 doctor:"
(cd "$PROJECT" && sous2 doctor) >"$WORLD/doctor.out" 2>&1
code=$?
lap "sous2 doctor"
sed 's/^/     /' "$WORLD/doctor.out"
cp "$WORLD/doctor.out" "$EVIDENCE/doctor.txt"
same "sous2 doctor exits 0" "$code" 0
server_pid >/dev/null

echo
echo "sous2 init:"
(cd "$PROJECT" && sous2 init) >"$WORLD/init.out" 2>&1
code=$?
lap "sous2 init"
sed 's/^/     /' "$WORLD/init.out"
same "sous2 init exits 0" "$code" 0
check "it wrote .sous/workflows/ticket.yaml" test -f "$PROJECT/.sous/workflows/ticket.yaml"

echo
echo "sous2 run ticket:"
RUN=$(cd "$PROJECT" && sous2 run ticket --ticket "Add a README that says what this project is." --set model=haiku --set effort=low 2>"$WORLD/run.err")
code=$?
lap "sous2 run ticket"
sed 's/^/     /' "$WORLD/run.err"
same "sous2 run ticket exits 0" "$code" 0
RUNS+=("$RUN")
RUN_DIR=$SOUS_HOME/runs/$RUN
note "the run: $RUN"
same "the run is running" "$(recorded "$RUN")" running

# The first step at work: the first line plan.1's agent wrote in its transcript.
FIRST=
for _ in $(seq 1 600); do
  FIRST=$(jq -r 'select(.role=="assistant") | .at' "$RUN_DIR/steps/plan/1/transcript.jsonl" 2>/dev/null | head -1)
  [ -n "$FIRST" ] && break
  [ "$(recorded "$RUN")" = running ] || break
  sleep 0.5
done
if [ -n "$FIRST" ]; then
  TIMES+=("$(printf '%-34s %7.1f s   (%6.1f s from the start)' "plan.1's first line of work" "$(bc <<<"scale=1; ($FIRST - $LAST) / 1000")" "$(bc <<<"scale=1; ($FIRST - $T0) / 1000")")")
  note "${TIMES[${#TIMES[@]}-1]}"
  ok "plan.1 is at work: $(jq -c 'select(.role=="assistant")' "$RUN_DIR/steps/plan/1/transcript.jsonl" | head -1 | cut -c1-200)"
else
  bad "plan.1 never wrote a line of work; the run is $(recorded "$RUN")"
  FIRST=$(now)
fi
TOTAL_MS=$((FIRST - T0))
TOTAL=$(bc <<<"scale=1; $TOTAL_MS / 1000")

echo
echo "The times:"
printf '     %s\n' "${TIMES[@]}"
printf '%s\n' "${TIMES[@]}" "total: $TOTAL s, the bar: $BAR_S s" >"$EVIDENCE/times.txt"
if [ "$TOTAL_MS" -lt $((BAR_S * 1000)) ]; then ok "from the install to the first step at work: $TOTAL s, under $BAR_S s"; else bad "from the install to the first step at work: $TOTAL s, not under $BAR_S s"; fi

echo
echo "The run goes on to the approval, on haiku:"
wait_run "$RUN" 600
same "the run waits for the plan's approval (wait exits 3)" "$WAIT_CODE" 3
same "what waits" "$(jq -r '.waits[0] | "\(.entry) \(.kind)"' <<<"$WAITED")" "approve-plan.1 approval"
same "plan.1 ran on haiku" "$(jq -r .model "$RUN_DIR/steps/plan/1/entry.json" | grep -c haiku)" 1
check "plan.1 saved plan.md" test -n "$(find "$RUN_DIR/steps/plan/1" -path '*/out/plan.md')"
sous2 stop "$RUN" >/dev/null
keep_run run

# What the packed page holds, for the record: the gate does not name the page.
code=$(curl -s -o /dev/null -w '%{http_code}' "$(server_field url)/")
note "GET / on the installed server answers $code; the packed cli2 holds $(tar tzf "$PACKS/sous-run-cli2-0.2.0.tgz" | grep -c '^package/view/') files under view/"

finish
