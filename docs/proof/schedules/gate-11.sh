#!/usr/bin/env bash
# Gate 11: install and uninstall write and remove the right file on macOS and on Linux, with
# stand-ins for launchctl and systemctl. No test loads a real service. Once, by hand on this Mac, a
# service under a temporary label and a temporary home fires a schedule, and is then removed.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/schedules/gate-11.sh                       # the part on the stand-ins
#   SOUS_SERVICE_CHECK=1 bash docs/proof/schedules/gate-11.sh  # and the by-hand check, macOS only
# The stand-in part runs the built cli's `sous service install|uninstall|status`, with and without
# --json, in a temporary home (world.sh). Its PATH starts with a folder of stand-in launchctl and
# systemctl scripts, which log each call and give a set answer to `print` and `is-active`. Each call
# checks first that `launchctl` and `systemctl` resolve to the stand-ins. Linux runs on this Mac
# with process.platform set to linux by a NODE_OPTIONS preload, which stays out of the program the
# file names. Tokens and keys sit in the environment of every call, and the script checks that none
# reaches either file. Then it runs the two test files of the service, and checks that the real
# launchd jobs and LaunchAgents folder are as they were when the script started.
# With SOUS_SERVICE_CHECK=1 it also runs the by-hand check of DESIGN.md: a real launchd job under
# the label run.sous.serve.check, whose plist sits in a temporary user home and whose SOUS_HOME is
# temporary, fires a `* * * * *` schedule on the fake programs. A trap stops each run it started,
# boots the job out and removes every temporary folder, whatever happens. It never touches
# run.sous.serve or run.sous.daemon, and never writes into the real ~/Library/LaunchAgents.
# Output goes to the terminal and to docs/proof/schedules/gate-11/run.log, and the by-hand check's
# whole output to docs/proof/schedules/gate-11/live.log. It exits non-zero when any step fails.

set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/world.sh"
cd "$ROOT"
OUT="$HERE/gate-11"
mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
UID_=$(id -u)
REAL_NODE=$("$NODE" -p 'process.execPath')
REAL_CLI=$("$NODE" -p 'require("fs").realpathSync(process.argv[1])' "$CLI")

# The by-hand check's folder and label. live_cleanup undoes all of it.
LIVE=""
CHECK_LABEL=run.sous.serve.check
LIVE_PIDS=()
trap 'live_cleanup > /dev/null 2>&1; drop_worlds' EXIT
trap 'exit 130' INT TERM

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

# Runs test files through the temp-HOME wrapper. It fails when no test ran or any failed, so a
# name pattern that matches nothing does not pass.
cli_test() {
  local tmp; tmp=$(mktemp "${TMPDIR:-/tmp}/sous-proof-test.XXXXXX")
  (cd "$ROOT/packages/cli" && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test "$@") > "$tmp" 2>&1
  local code=$?
  cat "$tmp"
  local passed; passed=$(sed -n 's/^ℹ pass \([0-9]*\)$/\1/p' "$tmp")
  rm -f "$tmp"
  [ "$code" = 0 ] && [ "${passed:-0}" -gt 0 ]
}

echo "# gate 11, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ), SOUS_SERVICE_CHECK=${SOUS_SERVICE_CHECK:-unset}" | tee -a "$LOG"

# want_eq <label> <got> <want>
want_eq() { if [ "$2" = "$3" ]; then echo "     $1: $2"; else echo "     WANT $1: $3"; echo "     got: $2"; return 1; fi; }

# want_text <label> <got> <want>: like want_eq, for text of many lines.
want_text() {
  if [ "$2" = "$3" ]; then echo "     $1:"; printf '%s\n' "$2" | sed 's/^/       | /'; return 0; fi
  echo "     WANT $1:"; printf '%s\n' "$3" | sed 's/^/       | /'
  echo "     got:"; printf '%s\n' "$2" | sed 's/^/       | /'
  return 1
}

# The state of the real launchd jobs of sous and of the real LaunchAgents folder, read only.
real_state() {
  [ "$(uname)" = Darwin ] || { echo "not macOS"; return 0; }
  local label
  for label in run.sous.serve run.sous.daemon "$CHECK_LABEL"; do
    launchctl print "gui/$UID_/$label" > /dev/null 2>&1
    echo "launchctl print gui/$UID_/$label exits $?"
  done
  echo "sous files in the real ~/Library/LaunchAgents: $(ls "$HOME/Library/LaunchAgents" 2>/dev/null | grep -i sous | tr '\n' ' ')"
}
REAL_BEFORE=$(real_state)

# ---------------------------------------------------------------------------------------------
# The stand-in part.

# Tokens and keys in the environment of every call. None may reach a file.
TOKENS=(CLAUDE_CODE_OAUTH_TOKEN=proof-claude-oauth-1 ANTHROPIC_API_KEY=proof-anthropic-2 OPENAI_API_KEY=proof-openai-3 \
  CODEX_API_KEY=proof-codex-4 GH_TOKEN=proof-gh-5 GITHUB_TOKEN=proof-github-6 LINEAR_API_KEY=proof-linear-7 \
  AWS_SECRET_ACCESS_KEY=proof-aws-8)

# svc_world: a world with the stand-ins and the platform preload. The stand-ins log each call to
# $W/calls.log. `print` and `is-active` say the job runs when $W/running is there, and a verb fails
# with exit 5 when $W/fail-<verb> is there.
svc_world() {
  new_world
  mkdir -p "$W/standins"
  local tool
  for tool in launchctl systemctl; do
    cat > "$W/standins/$tool" <<EOF
#!/bin/sh
printf '%s\n' "$tool \$*" >> '$W/calls.log'
verb=\$1; [ "\$1" = --user ] && verb=\$2
if [ -e '$W/fail-'"\$verb" ]; then echo "proof: \$verb refused" >&2; exit 5; fi
case "\$verb" in
  print) if [ -e '$W/running' ]; then printf '%s\n' "gui/$UID_/run.sous.serve = {" "	state = running" "}"; exit 0; fi
         echo "Could not find service" >&2; exit 113 ;;
  is-active) if [ -e '$W/running' ]; then echo active; exit 0; fi
         echo inactive; exit 3 ;;
esac
exit 0
EOF
    chmod +x "$W/standins/$tool"
  done
  printf 'Object.defineProperty(process, "platform", { value: process.env.PROOF_PLATFORM, configurable: true });\n' > "$W/platform.cjs"
  : > "$W/calls.log"
  SVC_PATH="$W/standins:/usr/bin:/bin"
}

# standins_first: launchctl and systemctl on the calls' PATH are the stand-ins, so no call reaches
# a real one.
standins_first() {
  local tool got
  for tool in launchctl systemctl; do
    got=$(env -i PATH="$SVC_PATH" /bin/sh -c "command -v $tool")
    [ "$got" = "$W/standins/$tool" ] || { echo "     WANT $tool to be the stand-in, got $got. Nothing ran."; return 1; }
  done
}

# svc <platform> <args...>: runs the built cli's `sous service <args>` on that platform, with the
# world's homes, the tokens, and XDG_CONFIG_HOME when SVC_XDG is set.
SVC_XDG=""
svc() {
  local platform=$1; shift
  local pre=() xdg=()
  [ "$platform" = linux ] && pre=(NODE_OPTIONS="--require $W/platform.cjs" PROOF_PLATFORM=linux)
  [ -n "$SVC_XDG" ] && xdg=(XDG_CONFIG_HOME="$SVC_XDG")
  standins_first || return 1
  (cd "$W/project" && env -i PATH="$SVC_PATH" HOME="$W/home" TMPDIR="${TMPDIR:-/tmp}" USER="${USER:-proof}" LANG=C.UTF-8 \
    SOUS_HOME="$W/sous" CLAUDE_CONFIG_DIR="$W/home/.claude" CODEX_HOME="$W/home/.codex" ${xdg[@]+"${xdg[@]}"} \
    "${TOKENS[@]}" ${pre[@]+"${pre[@]}"} "$NODE" "$CLI" service "$@") > "$W/out/stdout" 2> "$W/out/stderr"
  CODE_=$?
  OUT_=$(cat "$W/out/stdout"); ERR_=$(cat "$W/out/stderr")
  echo "   \$ sous service $*   (on $platform${SVC_XDG:+, XDG_CONFIG_HOME=$SVC_XDG})"
  echo "     exit $CODE_"
  [ -n "$OUT_" ] && echo "$OUT_" | sed 's/^/     stdout: /'
  [ -n "$ERR_" ] && echo "$ERR_" | sed 's/^/     stderr: /'
  return 0
}

# want_calls <lines...>: the stand-ins were called exactly so since the last check. It empties
# the log.
want_calls() {
  local got want; got=$(cat "$W/calls.log"); want=$(printf '%s\n' "$@" | grep .)
  : > "$W/calls.log"
  if [ "$got" = "$want" ]; then echo "     calls: ${got:-none}" | sed '2,$s/^/            /'; else echo "     WANT calls:"; printf '%s\n' "${want:-none}" | sed 's/^/       /'; echo "     got:"; printf '%s\n' "${got:-none}" | sed 's/^/       /'; return 1; fi
}

# want_json <label> <want>: the last call's stdout is this JSON, keys in this order.
want_json() { want_eq "$1" "$("$NODE" -e 'console.log(JSON.stringify(JSON.parse(process.argv[1])))' "$OUT_" 2>&1)" "$2"; }

# want_gone <file>, want_there <file>
want_gone() { if [ -e "$1" ]; then echo "     WANT no file at $1"; return 1; fi; echo "     no file at $1"; }
want_there() { if [ -e "$1" ]; then echo "     file at $1"; else echo "     WANT a file at $1"; return 1; fi; }

# no_tokens <file>: no token's name or value is in the file.
no_tokens() {
  local kv
  for kv in "${TOKENS[@]}"; do
    if grep -qF -e "${kv%%=*}" -e "${kv#*=}" "$1"; then echo "     WANT no ${kv%%=*} in $1"; return 1; fi
  done
  echo "     none of the ${#TOKENS[@]} tokens' names or values is in $(basename "$1")"
}

# The files as DESIGN.md gives them, for the world, with the env in its order: PATH, SOUS_HOME,
# XDG_CONFIG_HOME when set, then CLAUDE_CONFIG_DIR and CODEX_HOME.
env_pairs() {
  printf '%s\n' "PATH=$SVC_PATH" "SOUS_HOME=$W/sous"
  [ -n "$SVC_XDG" ] && printf '%s\n' "XDG_CONFIG_HOME=$SVC_XDG"
  printf '%s\n' "CLAUDE_CONFIG_DIR=$W/home/.claude" "CODEX_HOME=$W/home/.codex"
}
want_plist() {
  local vars; vars=$(env_pairs | while IFS= read -r kv; do printf '<key>%s</key><string>%s</string>' "${kv%%=*}" "${kv#*=}"; done)
  cat <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>run.sous.serve</string>
  <key>ProgramArguments</key>
  <array><string>$REAL_NODE</string><string>$REAL_CLI</string><string>serve</string><string>--no-open</string></array>
  <key>EnvironmentVariables</key>
  <dict>$vars</dict>
  <key>WorkingDirectory</key><string>$W/home</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$W/sous/serve.log</string>
  <key>StandardErrorPath</key><string>$W/sous/serve.log</string>
</dict>
</plist>
EOF
}
want_unit() {
  cat <<EOF
[Unit]
Description=sous serve, which fires sous schedules

[Service]
ExecStart="$REAL_NODE" "$REAL_CLI" "serve" "--no-open"
$(env_pairs | sed 's/^\(.*\)$/Environment="\1"/')
WorkingDirectory=%h
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
EOF
}

# A file's text, with a check that it ends in one newline.
text_of() { cat "$1"; [ "$(tail -c 1 "$1" | od -An -c | tr -d ' ')" = '\n' ] || echo "(no newline at the end)"; }

# 1. macOS: install, status, a second install, uninstall, and uninstall with nothing there.
case_darwin() {
  svc_world
  SVC_XDG="$W/home/.config"
  local file="$W/home/Library/LaunchAgents/run.sous.serve.plist"
  local dom="gui/$UID_"
  want_gone "$file" || return 1

  svc darwin install; want_code 0 || return 1
  want_eq "it printed" "$OUT_" "The sous service runs sous serve at each login, and runs now. Its file is $file." || return 1
  want_text "the plist" "$(text_of "$file")" "$(want_plist)" || return 1
  plutil -lint "$file" > /dev/null && echo "     plutil -lint: OK" || { echo "     WANT plutil to read the plist"; return 1; }
  want_calls "launchctl bootstrap $dom $file" || return 1
  no_tokens "$file" || return 1

  echo "   status while the stand-in says the job runs, and serve.json has a beat 5 s old"
  touch "$W/running"
  "$NODE" -e 'require("fs").writeFileSync(process.argv[1],JSON.stringify({pid:4242,url:"http://127.0.0.1:4318/",beat:new Date(Date.now()-5000).toISOString()}))' "$W/sous/serve.json"
  svc darwin status; want_code 0 || return 1
  want_text "status" "$OUT_" "$(printf '%s\n' "Service file: $file" "PATH: $SVC_PATH" "Running: yes" "sous serve: awake at http://127.0.0.1:4318/")" || return 1
  want_calls "launchctl print $dom/run.sous.serve" || return 1
  svc darwin status --json; want_code 0 || return 1
  want_json "status --json" "{\"installed\":true,\"file\":\"$file\",\"path\":\"$SVC_PATH\",\"running\":true,\"awake\":true,\"url\":\"http://127.0.0.1:4318/\",\"old\":null}" || return 1
  want_calls "launchctl print $dom/run.sous.serve" || return 1

  echo "   a second install boots the job out, writes the file again and bootstraps it"
  svc darwin install --json; want_code 0 || return 1
  want_json "install --json" "{\"file\":\"$file\",\"label\":\"run.sous.serve\",\"program\":[\"$REAL_NODE\",\"$REAL_CLI\",\"serve\",\"--no-open\"],\"path\":\"$SVC_PATH\"}" || return 1
  want_calls "launchctl bootout $dom/run.sous.serve" "launchctl bootstrap $dom $file" || return 1
  want_text "the plist" "$(text_of "$file")" "$(want_plist)" || return 1

  echo "   uninstall boots the job out and removes the file"
  rm -f "$W/running" "$W/sous/serve.json"
  svc darwin uninstall; want_code 0 || return 1
  want_eq "it printed" "$OUT_" "The sous service is removed. Its file was $file." || return 1
  want_gone "$file" || return 1
  want_calls "launchctl bootout $dom/run.sous.serve" || return 1
  svc darwin uninstall; want_code 0 || return 1
  want_eq "it printed" "$OUT_" "No sous service is installed." || return 1
  want_calls || return 1
  svc darwin status; want_code 0 || return 1
  want_text "status" "$OUT_" "$(printf '%s\n' "Service file: none, it would be $file" "Running: no" "sous serve: not awake")" || return 1
  want_calls "launchctl print $dom/run.sous.serve" || return 1

  echo "   uninstall --json, with a file and with none"
  svc darwin install; want_code 0 || return 1
  want_calls "launchctl bootstrap $dom $file" || return 1
  svc darwin uninstall --json; want_code 0 || return 1
  want_json "uninstall --json" "{\"removed\":\"$file\"}" || return 1
  want_gone "$file" || return 1
  want_calls "launchctl bootout $dom/run.sous.serve" || return 1
  svc darwin uninstall --json; want_code 0 || return 1
  want_json "uninstall --json" '{"removed":null}' || return 1
  want_calls || return 1
  svc darwin status --json; want_code 0 || return 1
  want_json "status --json" "{\"installed\":false,\"file\":\"$file\",\"path\":null,\"running\":false,\"awake\":false,\"url\":null,\"old\":null}" || return 1
  want_calls "launchctl print $dom/run.sous.serve" || return 1
  want_eq "files left in the LaunchAgents folder" "$(ls "$W/home/Library/LaunchAgents" | tr '\n' ' ')" "" || return 1
}
step "macOS: install writes ~/Library/LaunchAgents/run.sous.serve.plist as the design gives it and bootstraps it; status and --json read it back; a second install boots out first; uninstall boots out and removes the file" case_darwin

# 2. Linux, with XDG_CONFIG_HOME set and without it.
case_linux() {
  local xdg
  for xdg in custom unset; do
    svc_world
    if [ "$xdg" = custom ]; then SVC_XDG="$W/xdg"; else SVC_XDG=""; fi
    local folder="${SVC_XDG:-$W/home/.config}/systemd/user"
    local file="$folder/sous-serve.service"
    echo "   XDG_CONFIG_HOME $xdg, so the unit goes in $folder"
    want_gone "$file" || return 1

    svc linux install; want_code 0 || return 1
    want_eq "it printed" "$OUT_" "The sous service runs sous serve at each login, and runs now. Its file is $file." || return 1
    want_text "the unit" "$(text_of "$file")" "$(want_unit)" || return 1
    want_calls "systemctl --user daemon-reload" "systemctl --user enable --now sous-serve.service" || return 1
    no_tokens "$file" || return 1

    touch "$W/running"
    svc linux status; want_code 0 || return 1
    want_text "status" "$OUT_" "$(printf '%s\n' "Service file: $file" "PATH: $SVC_PATH" "Running: yes" "sous serve: not awake")" || return 1
    want_calls "systemctl --user is-active sous-serve.service" || return 1
    svc linux status --json; want_code 0 || return 1
    want_json "status --json" "{\"installed\":true,\"file\":\"$file\",\"path\":\"$SVC_PATH\",\"running\":true,\"awake\":false,\"url\":null,\"old\":null}" || return 1
    want_calls "systemctl --user is-active sous-serve.service" || return 1

    svc linux install --json; want_code 0 || return 1
    want_json "install --json" "{\"file\":\"$file\",\"label\":\"run.sous.serve\",\"program\":[\"$REAL_NODE\",\"$REAL_CLI\",\"serve\",\"--no-open\"],\"path\":\"$SVC_PATH\"}" || return 1
    want_calls "systemctl --user disable --now sous-serve.service" "systemctl --user daemon-reload" "systemctl --user enable --now sous-serve.service" || return 1

    rm -f "$W/running"
    svc linux uninstall; want_code 0 || return 1
    want_eq "it printed" "$OUT_" "The sous service is removed. Its file was $file." || return 1
    want_gone "$file" || return 1
    want_calls "systemctl --user disable --now sous-serve.service" || return 1
    svc linux uninstall --json; want_code 0 || return 1
    want_json "uninstall --json" '{"removed":null}' || return 1
    want_calls || return 1
    svc linux status; want_code 0 || return 1
    want_text "status" "$OUT_" "$(printf '%s\n' "Service file: none, it would be $file" "Running: no" "sous serve: not awake")" || return 1
    want_calls "systemctl --user is-active sous-serve.service" || return 1
    want_eq "files left in the unit folder" "$(ls "$folder" | tr '\n' ' ')" "" || return 1
    want_eq "a LaunchAgents folder" "$([ -e "$W/home/Library" ] && echo yes || echo no)" no || return 1
  done
}
step "Linux: install writes sous-serve.service in \${XDG_CONFIG_HOME:-~/.config}/systemd/user as the design gives it, reloads and enables it; status and --json read it back; uninstall disables it and removes the file" case_linux

# 3. A 0.1.0 file stops the install, changes nothing, and names the commands that remove it.
case_old() {
  local platform
  for platform in darwin linux; do
    svc_world
    SVC_XDG=""
    local old file
    if [ "$platform" = darwin ]; then
      old="$W/home/Library/LaunchAgents/run.sous.daemon.plist"; file="$W/home/Library/LaunchAgents/run.sous.serve.plist"
    else
      old="$W/home/.config/systemd/user/sous.service"; file="$W/home/.config/systemd/user/sous-serve.service"
    fi
    mkdir -p "$(dirname "$old")"
    printf 'the 0.1.0 file\n' > "$old"
    svc "$platform" install; want_code 1 || return 1
    want_eq "it printed" "$OUT_" "" || return 1
    if [ "$platform" = darwin ]; then
      want_text "it said on stderr" "$ERR_" "$(printf '%s\n' "sous: A sous 0.1.0 service is still installed at $old. Remove it first:" "  launchctl bootout gui/$UID_/run.sous.daemon" "  rm $old")" || return 1
    else
      want_text "it said on stderr" "$ERR_" "$(printf '%s\n' "sous: A sous 0.1.0 service is still installed at $old. Remove it first:" "  systemctl --user disable --now sous.service" "  rm $old")" || return 1
    fi
    want_gone "$file" || return 1
    want_eq "the 0.1.0 file, unchanged" "$(cat "$old")" "the 0.1.0 file" || return 1
    want_calls || return 1
    svc "$platform" install --json; want_code 1 || return 1
    want_eq "it printed under --json" "$OUT_" "" || return 1
    want_gone "$file" || return 1
    want_calls || return 1
    svc "$platform" status; want_code 0 || return 1
    want_eq "status's last line" "$(printf '%s\n' "$OUT_" | tail -n 1)" "A sous 0.1.0 service is still installed at $old." || return 1
    svc "$platform" status --json; want_code 0 || return 1
    want_eq "status --json old" "$("$NODE" -e 'console.log(JSON.parse(process.argv[1]).old)' "$OUT_")" "$old" || return 1
    : > "$W/calls.log"
  done
}
step "a 0.1.0 file (run.sous.daemon.plist, sous.service) stops install with exit 1 and the two commands that remove it; nothing is written or loaded; status names it" case_old

# 4. A load that fails exits 1 with the command and its stderr, and keeps the file.
case_failed_load() {
  local platform
  for platform in darwin linux; do
    svc_world
    SVC_XDG=""
    local file cmd verb
    if [ "$platform" = darwin ]; then
      file="$W/home/Library/LaunchAgents/run.sous.serve.plist"; verb=bootstrap; cmd="launchctl bootstrap gui/$UID_ $file"
    else
      file="$W/home/.config/systemd/user/sous-serve.service"; verb=enable; cmd="systemctl --user enable --now sous-serve.service"
    fi
    touch "$W/fail-$verb"
    svc "$platform" install; want_code 1 || return 1
    want_eq "it said on stderr" "$ERR_" "sous: sous wrote $file, and $cmd exited with 5: proof: $verb refused" || return 1
    want_there "$file" || return 1
    : > "$W/calls.log"
    svc "$platform" status; want_code 0 || return 1
    want_eq "status's first line" "$(printf '%s\n' "$OUT_" | head -n 1)" "Service file: $file" || return 1
    : > "$W/calls.log"
  done
}
step "a load that fails exits 1 with the command and its stderr, and keeps the file, so status shows it" case_failed_load

# 5. Only the kept variables reach the file: a world whose environment has every token, and also
# variables sous never copies, such as NODE_OPTIONS, which the Linux calls had.
case_kept_only() {
  svc_world
  SVC_XDG="$W/home/.config"
  svc darwin install; want_code 0 || return 1
  local plist="$W/home/Library/LaunchAgents/run.sous.serve.plist"
  want_eq "plist variables" "$(grep -o '<key>[A-Z_]*</key>' "$plist" | sed 's/<[^>]*>//g' | tr '\n' ' ')" "PATH SOUS_HOME XDG_CONFIG_HOME CLAUDE_CONFIG_DIR CODEX_HOME " || return 1
  no_tokens "$plist" || return 1
  svc linux install; want_code 0 || return 1
  local unit="$W/home/.config/systemd/user/sous-serve.service"
  want_eq "unit variables" "$(sed -n 's/^Environment="\([A-Z_]*\)=.*/\1/p' "$unit" | tr '\n' ' ')" "PATH SOUS_HOME XDG_CONFIG_HOME CLAUDE_CONFIG_DIR CODEX_HOME " || return 1
  no_tokens "$unit" || return 1
  if grep -qF -e NODE_OPTIONS -e PROOF_PLATFORM -e platform.cjs "$unit"; then echo "     WANT nothing of the platform preload in the unit"; return 1; fi
  echo "     nothing of the platform preload (NODE_OPTIONS, PROOF_PLATFORM) is in the unit"
}
step "no token or key from the environment reaches either file; each holds only PATH, SOUS_HOME, XDG_CONFIG_HOME, CLAUDE_CONFIG_DIR and CODEX_HOME" case_kept_only

# 6. The tests. Only these two files name launchctl, systemctl or the service's functions in code,
# and service.test.ts sets its PATH to an empty folder before any stand-in is made. Another test
# file may name them in a comment only, such as serve-service.test.ts's "It never runs launchctl or
# systemctl". A line of code that names them in any other file fails the step.
SERVICE_WORDS='launchctl|systemctl|installService|uninstallService|serviceStatus'
case_which_tests() {
  local files; files=$(grep -rlE "$SERVICE_WORDS" packages/*/test test 2>/dev/null | sort | tr '\n' ' ')
  echo "     test files that name the service: $files"
  local f code allowed="packages/cli/test/service-command.test.ts packages/cli/test/service.test.ts"
  for f in $allowed; do
    case " $files " in *" $f "*) ;; *) echo "     WANT $f to name the service"; return 1 ;; esac
  done
  for f in $files; do
    case " $allowed " in *" $f "*) continue ;; esac
    code=$(grep -nE "$SERVICE_WORDS" "$f" | grep -vE '^[0-9]+:[[:space:]]*(//|\*|/\*)')
    if [ -n "$code" ]; then echo "     WANT no code that names the service in $f:"; echo "$code" | sed 's/^/       /'; return 1; fi
    grep -nE "$SERVICE_WORDS" "$f" | sed "s|^|     only in a comment: $f:|"
  done
  grep -n '^process.env.PATH = NOTHING;' packages/cli/test/service.test.ts | sed 's/^/     service.test.ts:/' | grep . || { echo "     WANT service.test.ts to empty its PATH"; return 1; }
  grep -n 'PATH: `${bin}' packages/cli/test/service-command.test.ts | sed 's/^/     service-command.test.ts:/' | grep . || { echo "     WANT service-command.test.ts to put its stand-ins first"; return 1; }
}
step "only service.test.ts and service-command.test.ts name launchctl, systemctl or the service's functions in code, and each reaches stand-ins only" case_which_tests
step "service.test.ts: both platforms' files, loads, unloads, status, the 0.1.0 refusal, --json and no token" cli_test test/service.test.ts
step "service-command.test.ts: main.ts dispatches sous service to service.ts" cli_test test/service-command.test.ts

# 7. Nothing real changed.
case_real_untouched() {
  want_text "the real launchd jobs and LaunchAgents folder, as at the start" "$(real_state)" "$REAL_BEFORE"
}
step "the real run.sous.serve, run.sous.daemon and run.sous.serve.check jobs, and the real ~/Library/LaunchAgents, are as they were when the script started" case_real_untouched

# ---------------------------------------------------------------------------------------------
# The by-hand check, with SOUS_SERVICE_CHECK=1, on macOS.

# L <command...>: runs a command with the check's environment, in its project.
L() {
  (cd "$LIVE/project" && env -i PATH="$LIVE_PATH" HOME="$LIVE/home" TMPDIR="${TMPDIR:-/tmp}" USER="${USER:-proof}" LANG=C.UTF-8 \
    SOUS_HOME="$LIVE/sous" CLAUDE_CONFIG_DIR="$LIVE/home/.claude" CODEX_HOME="$LIVE/home/.codex" XDG_CONFIG_HOME="$LIVE/home/.config" \
    FAKE_LOG="$LIVE/fake.log" FAKE_RULES="$LIVE/rules.json" CLAUDE_CODE_OAUTH_TOKEN=proof-claude-oauth-1 "$@")
}

# check_job: installService or uninstallService with the check's setup. The setup is
# serviceSetup's, with the label run.sous.serve.check and FAKE_RULES and FAKE_LOG beside the kept
# variables. The program is the one main.ts builds.
check_job() { L "$NODE" "$LIVE/check.mjs" "$1" "$ROOT/packages/cli/dist" "$CLI"; }

# Stops each run of the check, boots the job out, removes the plist, kills a process of the check
# that is left, and removes the temporary folders. It runs at the end of the check and in the trap.
live_cleanup() {
  [ -n "$LIVE" ] || return 0
  local id pid
  for id in $(ls "$LIVE/sous/runs" 2>/dev/null); do
    echo "   \$ sous stop $id"
    L "$NODE" "$CLI" stop "$id" 2>&1 | sed 's/^/     /'
  done
  echo "   uninstallService with the check's setup"
  check_job uninstall 2>&1 | sed 's/^/     /'
  launchctl bootout "gui/$UID_/$CHECK_LABEL" > /dev/null 2>&1
  rm -f "$LIVE/home/Library/LaunchAgents/$CHECK_LABEL.plist"
  local i
  for i in $(seq 1 50); do launchctl print "gui/$UID_/$CHECK_LABEL" > /dev/null 2>&1 || break; sleep 0.2; done
  # A process of the check: one the script saw, whose command line names the built cli, or a fake.
  for pid in ${LIVE_PIDS[@]+"${LIVE_PIDS[@]}"}; do
    if ps -o command= -p "$pid" 2>/dev/null | grep -qE "$REAL_CLI|$CLI|$ROOT/test/fakes/"; then
      echo "     process $pid of the check still runs, so it is killed"; kill -KILL "$pid" 2>/dev/null
    fi
  done
  rm -rf "$LIVE"
  LIVE=""
}

live() {
  [ "$(uname)" = Darwin ] || { echo "     the by-hand check runs on macOS only"; return 1; }
  [ "$CHECK_LABEL" != run.sous.serve ] && [ "$CHECK_LABEL" != run.sous.daemon ] || return 1
  if launchctl print "gui/$UID_/$CHECK_LABEL" > /dev/null 2>&1; then echo "     WANT no $CHECK_LABEL job before the check"; return 1; fi
  echo "     launchctl print gui/$UID_/$CHECK_LABEL fails before the check, so no such job is loaded"

  LIVE=$(mktemp -d "${TMPDIR:-/tmp}/sous-service-check.XXXXXX"); LIVE=$(cd "$LIVE" && pwd -P)
  LIVE_PATH="$LIVE/bin:$(dirname "$REAL_NODE"):/usr/bin:/bin:/usr/sbin:/sbin"
  mkdir -p "$LIVE/home/.claude" "$LIVE/home/.codex" "$LIVE/home/.config" "$LIVE/sous" "$LIVE/project" "$LIVE/bin"
  printf '{"claudePath":"%s","codexPath":"%s"}\n' "$ROOT/test/fakes/claude" "$ROOT/test/fakes/codex" > "$LIVE/sous/config.json"
  printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE" "$CLI" > "$LIVE/bin/sous"; chmod +x "$LIVE/bin/sous"
  git -C "$LIVE/project" init -q -b main
  git -C "$LIVE/project" -c user.name=Proof -c user.email=proof@example.com commit -q --allow-empty -m "First commit"
  printf '.sous/\n.claude/\n.codex/\n' > "$LIVE/project/.git/info/exclude"
  mkdir -p "$LIVE/project/.sous/workflows"
  cat > "$LIVE/project/.sous/workflows/tick.md" <<'EOF'
---
place: folder
on:
  schedule: "* * * * *"
team:
  ticker:
    to: [done]
---
Say the time.
EOF
  echo '[{"calls":[{"tool":"handoff","args":{"to":"done","message":"The time is now."}}],"answer":"Done."}]' > "$LIVE/rules.json"
  cat > "$LIVE/check.mjs" <<'EOF'
// The by-hand check's setup: serviceSetup's, with a temporary label and the fakes' variables.
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const [mode, dist, cli] = process.argv.slice(2);
const service = await import(pathToFileURL(join(dist, "service.js")).href);
const { homePaths } = await import(pathToFileURL(join(dist, "home.js")).href);
const program = [process.execPath, ...process.execArgv, realpathSync(cli), "serve", "--no-open"];
const base = service.serviceSetup(homePaths(process.env.SOUS_HOME), program);
const setup = { ...base, label: "run.sous.serve.check", env: { ...base.env, FAKE_RULES: process.env.FAKE_RULES, FAKE_LOG: process.env.FAKE_LOG } };
if (setup.label !== "run.sous.serve.check" || !setup.userHome.includes("sous-service-check.")) throw new Error("not the check's setup");
console.log(`setup: ${JSON.stringify(setup)}`);
process.exitCode = mode === "install" ? await service.installService(setup, true, console.log) : service.uninstallService(setup, true, console.log);
EOF
  echo "     user home $LIVE/home, SOUS_HOME $LIVE/sous, project $LIVE/project"

  echo "   \$ sous schedule on tick"
  L "$NODE" "$CLI" schedule on tick 2>&1 | sed 's/^/     /'
  [ "${PIPESTATUS[0]}" = 0 ] || { echo "     WANT schedule on to exit 0"; return 1; }

  echo "   installService with the label $CHECK_LABEL"
  local t0; t0=$("$NODE" -p 'Date.now()')
  check_job install > "$LIVE/install.out" 2>&1
  local code=$?
  sed 's/^/     /' "$LIVE/install.out"
  want_eq "installService's exit" "$code" 0 || return 1
  local plist="$LIVE/home/Library/LaunchAgents/$CHECK_LABEL.plist"
  want_there "$plist" || return 1
  echo "     the plist:"; sed 's/^/       | /' "$plist"
  no_tokens "$plist" || return 1
  [ ! -e "$HOME/Library/LaunchAgents/$CHECK_LABEL.plist" ] && echo "     no $CHECK_LABEL.plist in the real ~/Library/LaunchAgents" || { echo "     WANT no plist in the real LaunchAgents"; return 1; }

  echo "   launchd runs the job"
  local i state=""
  for i in $(seq 1 50); do
    state=$(launchctl print "gui/$UID_/$CHECK_LABEL" 2>/dev/null | grep -E '^[[:space:]]*(state|pid|path|program|working directory|last exit code) = ' | sed 's/^[[:space:]]*//')
    printf '%s\n' "$state" | grep -q '^state = running' && break; sleep 0.2
  done
  printf '%s\n' "$state" | sed 's/^/     launchctl print: /'
  printf '%s\n' "$state" | grep -q '^state = running' || { echo "     WANT state = running"; return 1; }

  echo "   waiting up to 150 s for a run whose record has schedule"
  local found; found=$("$NODE" -e '
const fs=require("fs"),path=require("path");const dir=process.argv[1];const t0=Date.now();
(function poll(){let ids=[];try{ids=fs.readdirSync(dir)}catch{}
for(const id of ids){try{const r=JSON.parse(fs.readFileSync(path.join(dir,id,"run.json"),"utf8"));if(r.schedule){console.log(id+" "+((Date.now()-t0)/1000).toFixed(1));return}}catch{}}
if(Date.now()-t0>150000){console.log("none");return}setTimeout(poll,500)})();' "$LIVE/sous/runs")
  local id=${found%% *}
  echo "     serve.log:"; sed 's/^/       | /' "$LIVE/sous/serve.log" 2>/dev/null
  [ "$id" != none ] || { echo "     WANT a run with schedule within 150 s"; return 1; }
  echo "     run $id has schedule, ${found#* } s after the wait began, $(( ($("$NODE" -p 'Date.now()') - t0) / 1000 )) s after the install"
  echo "     its schedule: $(L "$NODE" -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).schedule))' "$LIVE/sous/runs/$id/run.json")"
  LIVE_PIDS+=("$(L "$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)' "$LIVE/sous/runs/$id/run.json")")

  echo "   the serve that launchd started"
  local spid; spid=$("$NODE" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)' "$LIVE/sous/serve.json")
  LIVE_PIDS+=("$spid")
  echo "     serve.json: $(cat "$LIVE/sous/serve.json")"
  echo "     process $spid: $(ps -o command= -p "$spid")"
  echo "     its parent: $(ps -o ppid= -p "$spid" | tr -d ' ') ($(ps -o command= -p "$(ps -o ppid= -p "$spid" | tr -d ' ')"))"
  want_eq "its working folder" "$(lsof -a -p "$spid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')" "$LIVE/home" || return 1
  printf '%s\n' "$state" | grep -q "^pid = $spid$" && echo "     launchctl's pid is serve.json's pid" || { echo "     WANT launchctl's pid to be $spid"; return 1; }

  echo "   \$ sous wait $id --timeout 60"
  L "$NODE" "$CLI" wait "$id" --timeout 60 2>&1 | sed 's/^/     /'
  want_eq "wait's exit" "${PIPESTATUS[0]}" 0 || return 1
  L "$NODE" "$CLI" status "$id" 2>&1 | head -n 2 | sed 's/^/     status: /'

  echo "   cleanup: stop the runs, uninstall, remove the folders"
  local kept="$LIVE"
  live_cleanup
  if launchctl print "gui/$UID_/$CHECK_LABEL" > /dev/null 2>&1; then echo "     WANT launchctl print gui/$UID_/$CHECK_LABEL to fail after the check"; return 1; fi
  launchctl print "gui/$UID_/$CHECK_LABEL" 2>&1 | head -n 1 | sed 's/^/     launchctl print after: /'
  echo "     launchctl print gui/$UID_/$CHECK_LABEL fails after the check"
  want_gone "$kept" || return 1
  local pid left=""
  for pid in ${LIVE_PIDS[@]+"${LIVE_PIDS[@]}"}; do kill -0 "$pid" 2>/dev/null && left="$left $pid"; done
  want_eq "processes of the check left" "${left:-none}" none || return 1
}

if [ "${SOUS_SERVICE_CHECK:-}" = 1 ]; then
  live_log="$OUT/live.log"
  echo "# gate 11 by-hand check, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$live_log"
  echo "== by hand on this Mac: a launchd job under $CHECK_LABEL, in a temporary user home and SOUS_HOME, fires a * * * * * schedule, and is then removed" | tee -a "$LOG"
  if live >> "$live_log" 2>&1; then
    echo "   ok" | tee -a "$LOG" "$live_log"
  else
    echo "   FAILED (exit $?)" | tee -a "$LOG" "$live_log"; failed=1
  fi
  grep -E 'launchctl print|run [0-9]{8}-|its schedule|working folder|pid is|after the install|wait.s exit|WANT|fails (before|after)' "$live_log" | sed 's/^/   /' >> "$LOG"
  echo "   whole output in $live_log" >> "$LOG"
  step "after the by-hand check, the real jobs and LaunchAgents folder are as they were" case_real_untouched
else
  echo "== the by-hand check: skipped, set SOUS_SERVICE_CHECK=1 to run it" | tee -a "$LOG"
fi

if [ "$failed" = 0 ]; then echo "gate 11: all steps passed" | tee -a "$LOG"; else echo "gate 11: FAILED, see $LOG" | tee -a "$LOG"; fi
exit $failed
