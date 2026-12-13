# What the walk-through scripts of story 3, gate 2 share, sourced by story-3-2a.sh, story-3-2b.sh
# and story-3-2c.sh after world.sh: `sous serve` on the world's sous home, the page shots, and the
# stop of both at the end.

CHECK3="$PROOF/check-3.mjs"
SERVE_PID=""
SERVE_PORT=""

# Stops the server by its pid, then every run of the worlds and the worlds themselves.
stop_all() {
  [ -n "$SERVE_PID" ] && kill -TERM "$SERVE_PID" 2>/dev/null
  drop_worlds
}

# serve_page: starts `sous serve --port <port> --no-open` in the project, on the world's sous home,
# on $PORT, else a free port, and waits until it answers.
serve_page() {
  local unset=() name
  for name in "${DROPPED[@]}"; do unset+=(-u "$name"); done
  SERVE_PORT=${PORT:-$("$NODE" -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}
  (cd "$P" && exec env "${unset[@]}" SOUS_HOME="$H" PATH="$W/bin:$PATH" "$NODE" "$CLI" serve --port "$SERVE_PORT" --no-open) > "$W/serve.log" 2>&1 &
  SERVE_PID=$!
  echo "   \$ sous serve --port $SERVE_PORT --no-open   (pid $SERVE_PID, in the project)"
  until_ 30 "the server answers on port $SERVE_PORT" curl -sf "http://127.0.0.1:$SERVE_PORT/api/home" || { redact < "$W/serve.log"; return 1; }
}

# stop_page: stops the server by its pid, and checks that the port no longer answers.
stop_page() {
  [ -n "$SERVE_PID" ] || { echo "     no server to stop"; return 0; }
  kill -TERM "$SERVE_PID" && echo "     stopped the server, pid $SERVE_PID"
  local i
  for i in 1 2 3 4 5; do kill -0 "$SERVE_PID" 2>/dev/null || break; sleep 1; done
  kill -0 "$SERVE_PID" 2>/dev/null && { echo "     the server still runs"; return 1; }
  SERVE_PID=""
  curl -sf "http://127.0.0.1:$SERVE_PORT/api/home" >/dev/null && { echo "     the port still answers"; return 1; }
  echo "     the port no longer answers"
}

# shot <scene> <args...>: one scene of page-3.mjs on the server, with its screenshot in $OUT.
shot() {
  local out code
  out=$("$NODE" "$PROOF/page-3.mjs" "http://127.0.0.1:$SERVE_PORT" "$H" "$OUT" "$@" 2>&1)
  code=$?
  echo "   page: $1 ${*:2}"
  printf '%s\n' "$out" | redact
  echo "     page-3.mjs exited $code; the screenshot is ${OUT#"$ROOT"/}/${*: -1}"
  return $code
}

# check3 <check> [args...]: one check of check-3.mjs on the world, which prints what it read.
check3() { "$NODE" "$CHECK3" "$1" "$H" "$W" "$STARTED_AT" "${@:2}" 2>&1 | redact; return "${PIPESTATUS[0]}"; }

# messages_of <run> <js expression on m>: whether a line of the run's messages.jsonl matches.
message_in() {
  "$NODE" -e '
    const fs = require("fs"), f = process.argv[1];
    const ls = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    process.exit(ls.some((m) => eval(process.argv[2])) ? 0 : 1);' "$H/runs/$1/messages.jsonl" "$2"
}

# shell_ran <run> <member> <regex>: whether the member ran a shell command that matches, from its
# transcript: a Bash call on Claude Code, an exec or shell call on Codex.
shell_ran() {
  "$NODE" -e '
    const fs = require("fs"), f = process.argv[1];
    const ls = fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    const re = new RegExp(process.argv[2]);
    process.exit(ls.some((l) => l.kind === "toolCall" && /Bash|exec|shell/.test(l.toolName ?? "") && re.test(l.text)) ? 0 : 1);' "$H/runs/$1/transcripts/$2.jsonl" "$3"
}

# broken <name> <want> <js>: copies the world's runs and its saved tree into $W/broken, runs the JS
# on the copy, then the check in CHECK_ARGS on the copy, with the copy's tree file last, and wants
# exit 1 with a FAIL line that has <want>. The JS has B (the copy's folder), L (the lead's run id),
# tree (the copy's tree file), run(id) (a run's folder in the copy), json, put, jsonl and putl.
broken() {
  local name=$1 want=$2 js=$3 B="$W/broken" out code
  rm -rf "$B"; mkdir -p "$B/home"
  cp -R "$H/runs" "$B/home/runs"
  cp "$W/tree.json" "$B/tree.json"
  "$NODE" -e '
    const fs = require("fs"), path = require("path");
    const [B, L, code] = process.argv.slice(1);
    const run = (id) => path.join(B, "home", "runs", id);
    const json = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
    const put = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));
    const jsonl = (f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const putl = (f, ls) => fs.writeFileSync(f, ls.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const tree = path.join(B, "tree.json");
    eval(code);' "$B" "${CHECK_ARGS[1]}" "$js" || { echo "     the break $name did not apply"; return 1; }
  out=$("$NODE" "$CHECK3" "${CHECK_ARGS[0]}" "$B/home" "$W" "$STARTED_AT" "${CHECK_ARGS[@]:1}" "$B/tree.json" 2>&1)
  code=$?
  { echo "\$ node check-3.mjs ${CHECK_ARGS[0]} ... <the records with the break: $name>"; printf '%s\n' "$out"; echo "exit $code"; echo; } | sed "s#$W#<world>#g" | redact >> "$OUT/could-fail.txt"
  echo "     break $name: the check exited $code; its FAIL lines:"
  printf '%s\n' "$out" | grep FAIL | sed "s#$W#<world>#g" | redact
  rm -rf "$B"
  if [ "$code" = 1 ] && printf '%s\n' "$out" | grep FAIL | grep -qF "$want"; then return 0; fi
  echo "     WANT exit 1 and a FAIL line with: $want"
  return 1
}

# helpers_are <run> <n>: the run's record lists n helpers. A function, so that until_ reads the
# record again on each try.
helpers_are() { test "$(record "$1" '(r.helpers ?? []).length')" = "$2"; }

# held <lead>: prints each run of the lead's tree that waits for a usage limit, with the limit, and
# succeeds when there is one.
held() {
  "$NODE" -e '
    const fs = require("fs"), path = require("path");
    const [home, lead] = process.argv.slice(1);
    const rec = (id) => JSON.parse(fs.readFileSync(path.join(home, "runs", id, "run.json"), "utf8"));
    const walk = (id) => [id, ...(rec(id).helpers ?? []).flatMap((h) => walk(h.id))];
    const out = walk(lead).map((id) => [id, rec(id)]).filter(([, r]) => r.limit && !["done", "failed", "stopped"].includes(r.status));
    for (const [id, r] of out) console.log(`${id} (${r.parent?.name ?? "the lead"}): ${JSON.stringify(r.limit)}`);
    process.exit(out.length ? 0 : 1);' "$H" "$1"
}

# ended_or_held <lead>: the lead's run ended, or a run of its tree waits for a usage limit.
ended_or_held() {
  case "$(record "$1" r.status)" in done | failed | stopped) return 0 ;; esac
  held "$1" >/dev/null
}

# if_held <lead>: when a run of the lead's tree waits for a usage limit, says so, keeps the records,
# stops the lead with sous stop, sets BLOCKED and succeeds. Otherwise it fails.
if_held() {
  held "$1" > "$W/held.txt" || return 1
  echo "     BLOCKED: a run waits for a usage limit:"
  redact < "$W/held.txt" | sed 's/^/       /'
  redact < "$W/held.txt" > "$OUT/held.txt"
  keep_records "$OUT/records" "$1"
  call stop "$1"
  BLOCKED=1
}

# blocked_stop: after a step, ends the script as blocked when a usage limit held a run.
blocked_stop() { [ "$BLOCKED" = 1 ] && finish_walk; return 0; }

# wait_end <lead>: waits for the lead's run to end, for 15 minutes at most. When a run of its tree
# waits for a usage limit instead, it says so, stops the lead with sous stop, sets BLOCKED and
# returns 2. Otherwise it runs sous wait, which then returns at once, and keeps what it printed.
BLOCKED=0
wait_end() {
  until_ 900 "the run ended, or a run of its tree waits for a usage limit" ended_or_held "$1" || true
  if_held "$1" && return 2
  call wait "$1" --timeout 120 --json
  printf 'exit %s\n%s\n%s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/wait.txt"
  want_code 0
}

# finish_walk: as finish in world.sh, and exits 2, blocked, when a usage limit held a run.
finish_walk() {
  if [ "$BLOCKED" = 1 ]; then
    echo "story $STORY, gate $GATE: BLOCKED by a usage limit, see ${LOG#"$ROOT"/}" | tee -a "$LOG"
    exit 2
  fi
  finish
}
