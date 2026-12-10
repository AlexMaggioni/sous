#!/usr/bin/env bash
# Story 3, gate 4: open point 8. On a temporary HOME with no login, and empty CLAUDE_CONFIG_DIR and
# CODEX_HOME folders of their own, it records what `claude` and `codex` print for a version, for a
# login status, for a model list (the way sous asks each program for its models, and `codex debug
# models`), and for a turn, and what `sous catalog` and `sous catalog --json` report. Then it runs
# `sous run` on each program. The checks say whether "ready" in the catalog means less than
# "logged in".
#
# Each command runs under `env -i`, with only PATH, HOME, TMPDIR, CLAUDE_CONFIG_DIR, CODEX_HOME,
# SOUS_HOME, USER, LOGNAME and LANG, all but the last three inside the world's temporary folder. PATH
# holds the world's own bin folder (sous, and links to the real claude and codex programs, found on
# the caller's PATH past any wrapper script), node's folder and the system folders. No API key, token
# or login of the caller's reaches the commands, and nothing logs the real programs out. USER stays,
# so a program that looks for its login in the macOS keychain looks where it would for the person.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-4.sh
# It needs no login and spends no tokens: every turn fails before it reaches a model. Output goes to
# the terminal and to docs/proof/dynamic-workflows/story-3-4/run.log, and each command's stdout,
# stderr, exit code and time to story-3-4/outputs/. It exits non-zero when a check fails.

set -uo pipefail
STORY=3
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 4
CHECK3="$PROOF/check-3.mjs"
SAVED="$OUT/outputs"
mkdir -p "$SAVED"

# The first program of this name on the caller's PATH that is not a script that starts another
# one, such as a launcher that picks an account. Codex's npm launcher is a node script, and counts.
real_program() {
  local name=$1 dir path
  local IFS=:
  for dir in $PATH; do
    path="$dir/$name"
    [ -x "$path" ] && [ ! -d "$path" ] || continue
    if head -c 2 "$path" | grep -q '#!'; then
      head -n 1 "$path" | grep -q 'node' && { echo "$path"; return 0; }
      continue
    fi
    echo "$path"; return 0
  done
  return 1
}

no_login_world() {
  new_world
  T="$W/no-login"
  mkdir -p "$T/home" "$T/claude-config" "$T/codex-home" "$T/tmp" "$T/work" "$W/progs"
  local claude codex
  claude=$(real_program claude) || { echo "     no claude on PATH"; return 1; }
  codex=$(real_program codex) || { echo "     no codex on PATH"; return 1; }
  ln -s "$claude" "$W/progs/claude"
  ln -s "$codex" "$W/progs/codex"
  echo "     claude: $claude" | redact
  echo "     codex: $codex" | redact
  CLEAN_PATH="$W/bin:$W/progs:$(dirname "$NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
  echo "     temporary HOME $T/home, CLAUDE_CONFIG_DIR $T/claude-config, CODEX_HOME $T/codex-home, SOUS_HOME $H"
  echo "     each is empty: $(find "$T/home" "$T/claude-config" "$T/codex-home" "$H" -mindepth 1 | wc -l | tr -d ' ') files"
}
step "a temporary HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and SOUS_HOME, all empty, and a scratch project" no_login_world

# nl <name> <folder> <command...>: runs the command with no login in the folder, and saves its
# stdout, stderr, exit code and seconds as <name>.out, .err, .code and .secs, with home paths cut.
nl() {
  local name=$1 dir=$2; shift 2
  local t0 t1 code
  t0=$(date +%s)
  (cd "$dir" && env -i PATH="$CLEAN_PATH" HOME="$T/home" TMPDIR="$T/tmp" CLAUDE_CONFIG_DIR="$T/claude-config" CODEX_HOME="$T/codex-home" SOUS_HOME="$H" USER="$(id -un)" LOGNAME="$(id -un)" LANG=en_US.UTF-8 "$@") < /dev/null > "$W/out/stdout" 2> "$W/out/stderr"
  code=$?
  t1=$(date +%s)
  redact < "$W/out/stdout" > "$SAVED/$name.out"
  redact < "$W/out/stderr" > "$SAVED/$name.err"
  echo "$code" > "$SAVED/$name.code"
  echo $((t1 - t0)) > "$SAVED/$name.secs"
  echo "   \$ $*" | sed "s#$W#<world>#g" | redact
  echo "     exit $code after $((t1 - t0)) s"
  if [ "${LINES_:-12}" -gt 0 ]; then
    head -n "${LINES_:-12}" "$SAVED/$name.out" | sed 's/^/     stdout: /'
    head -n "${LINES_:-12}" "$SAVED/$name.err" | sed 's/^/     stderr: /'
  fi
  return 0
}

versions() {
  nl claude-version "$T/work" claude --version
  nl claude-auth-status "$T/work" claude auth status
  nl codex-version "$T/work" codex --version
  nl codex-login-status "$T/work" codex login status
}
step "claude and codex print their version and say whether they are logged in" versions

# The model lists the way sous asks for them: the harnesses package's models(), which sous catalog
# and the start tool's model check call. Claude Code's comes from the Agent SDK's supportedModels(),
# Codex's from its app-server's model/list without hidden models.
models() {
  cat > "$W/models.mjs" <<EOF
import { createHarness } from "$ROOT/packages/harnesses/dist/index.js";
const out = [];
for (const id of ["claude", "codex"]) {
  const t = Date.now();
  try { out.push({ id, models: await createHarness(id).models(), ms: Date.now() - t }); }
  catch (e) { out.push({ id, error: String(e?.message ?? e), ms: Date.now() - t }); }
}
console.log(JSON.stringify(out, null, 2));
process.exit(0);
EOF
  LINES_=40 nl harness-models "$T/work" node "$W/models.mjs"
  cp "$SAVED/harness-models.out" "$SAVED/harness-models.json"
  LINES_=0 nl codex-debug-models "$T/work" codex debug models
  "$NODE" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log("     codex debug models: "+j.models.map(m=>m.slug+" ("+m.visibility+")").join(", "))' "$SAVED/codex-debug-models.out"
}
step "each program's model list, as sous asks for it, and codex debug models" models

turns() {
  nl claude-turn "$T/work" claude -p "Reply ok" --model haiku --effort low
  nl codex-turn "$T/work" codex exec -m "$LUNA" -c model_reasoning_effort=low --skip-git-repo-check "Reply ok"
}
step "a turn on each program" turns

catalog() {
  LINES_=30 nl sous-catalog "$P" sous catalog
  LINES_=0 nl sous-catalog-json "$P" sous catalog --json
}
step "sous catalog and sous catalog --json" catalog

sous_runs() {
  LINES_=20 nl sous-run-claude "$P" sous run --wait --json --timeout 120 --set model=haiku --set effort=low "Reply ok, then hand to done."
  LINES_=20 nl sous-run-codex "$P" sous run --wait --json --timeout 120 --set harness=codex --set "model=$LUNA" --set effort=low "Reply ok, then hand to done."
  local f
  for f in "$H"/runs/*/run.json; do mkdir -p "$OUT/records/$(basename "$(dirname "$f")")"; redact < "$f" > "$OUT/records/$(basename "$(dirname "$f")")/run.json"; done
}
step "sous run on each program" sous_runs

checks() { "$NODE" "$CHECK3" point8 "$H" "$W" "$STARTED_AT" "$SAVED" "$T" 2>&1 | redact; return "${PIPESTATUS[0]}"; }
step "what each program and sous catalog report, and whether ready means less than logged in" checks

# The same check on outputs that break it: a Claude Code that says it is logged in, and a catalog
# that calls Codex not ready. The check must fail on both.
could_fail() {
  local d="$W/broken" out code
  cp -R "$SAVED" "$d"
  perl -pi -e 's/"loggedIn": false/"loggedIn": true/' "$d/claude-auth-status.out"
  "$NODE" -e '
    const fs = require("fs"), f = process.argv[1];
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const row = j.harnesses.find((h) => h.name === "codex");
    Object.assign(row, { state: "failing", problem: "Codex is not logged in.", models: [] });
    fs.writeFileSync(f, JSON.stringify(j, null, 2));' "$d/sous-catalog-json.out"
  out=$("$NODE" "$CHECK3" point8 "$H" "$W" "$STARTED_AT" "$d" 2>&1)
  code=$?
  { echo "\$ node check-3.mjs point8 ... <outputs with loggedIn true and Codex failing>"; printf '%s\n' "$out"; echo "exit $code"; } | sed "s#$W#<world>#g" | redact > "$OUT/could-fail.txt"
  echo "     check-3.mjs point8 on the broken outputs exited $code; its FAIL lines:"
  printf '%s\n' "$out" | grep FAIL | sed "s#$W#<world>#g" | redact
  [ "$code" = 1 ] && printf '%s\n' "$out" | grep -q 'FAIL claude auth status exited 1 with loggedIn true' && printf '%s\n' "$out" | grep -q 'FAIL sous catalog --json: codex has state failing' && printf '%s\n' "$out" | grep -q 'FAIL "ready" means less than "logged in"'
}
step "the check fails on outputs where Claude Code is logged in and Codex is not ready" could_fail

finish
