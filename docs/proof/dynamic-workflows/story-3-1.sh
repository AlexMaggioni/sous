#!/usr/bin/env bash
# Story 3, gate 1: the shape a plain session picks. Three plain Claude Code sessions (claude -p,
# Sonnet, low effort), each in a scratch project of its own that holds the branch's skill in
# .claude/skills/sous/ and the branch's sous first on the PATH, get one task each. The tasks differ
# by the rows of the skill's "Lead with helpers" table, and the prompts ask for the work in plain
# words: they name no shape, no sous command and no workflow. The check reads each session's
# commands from its stream-json and the records in its world's sous home, and fails when a session
# picks another shape than the one written below before the runs.
#
# The shapes each task should get, written before the runs (the script also writes them to
# story-3-1/expected.txt before the first session starts):
#   parts  Three docs that don't need each other. One run per part: three `sous run`, one per doc
#          (row "Parts that don't need each other", from your own session: `sous run` once per
#          part).
#   team   A fix that one agent writes and a second reviews and sends back until it's right, for
#          this fix only. A team on the fly: a workflow file in a `mktemp -d` folder, `sous check
#          <path>`, then `sous run <path>` (row "Agents that must talk to each other or loop ... for
#          this task only").
#   saved  The changelog entry for a version, which the project's saved workflow
#          .sous/workflows/changelog.md does, with the version as its input. A saved workflow:
#          `sous run changelog --version 0.4.0` (row "A shape you'll use again, or one that already
#          exists for the job"; "An existing workflow comes before a new one").
#
# The sessions run with --setting-sources project,local and --permission-mode bypassPermissions.
# The person's own user-level skill named sous, if one is installed, wins over a project's skill of
# the same name, so with the user's settings a session would read that skill and not the branch's.
# Leaving the user's settings out loads the project's copy; it also drops the person's permission
# mode, so the script gives bypassPermissions, as the person's own sessions run.
#
# Each session is told not to wait for its runs. Once the session ends and the check has read the
# records, the script stops every run the session started with sous stop.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-1.sh
# KINDS picks the tasks (default "parts team saved"). ROUNDS (default 1) runs each task that many
# times, each in a new world; the gate passes only when every session picks its shape. A model may
# pick differently from one session to the next, so ROUNDS=3 shows how often it picks right. Output
# goes to the terminal and to docs/proof/dynamic-workflows/story-3-1/run.log, with each session's
# stream-json, home paths cut. The files of round 1 are named after the task, such as
# session-saved.jsonl; a later round adds its number, such as session-saved-2.jsonl.

set -uo pipefail
STORY=3
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 1
CHECK3="$PROOF/check-3.mjs"
KINDS="${KINDS:-parts team saved}"
ROUNDS="${ROUNDS:-1}"
SKILL_SRC="$ROOT/packages/cli/skill/sous/SKILL.md"

# The first claude on the PATH that is the program itself, not a wrapper script of another tool.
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
CLAUDE_BIN=$(real_program claude) || { echo "no claude on PATH"; exit 1; }

PROMPT_parts="I need three short docs written, and I'd like agents to write them in the background while I keep working here: a one-paragraph explanation of slugify in docs/slugify.md, one of titleCase in docs/title-case.md, and one of truncate in docs/truncate.md. All three functions are in src/text.js, and each doc stands alone. Use Haiku at low effort. Start the work, tell me how to follow it, and don't wait for it to finish."
PROMPT_team="truncate in src/text.js can cut a word in half. I'd like agents in the background to fix it so it cuts at the last space before the limit, with a test in test/text.test.js. One agent should write the fix, and a second agent should review it and send it back to the first until it's right and npm test passes. I only need that setup for this one fix. Use Haiku at low effort for both. Start the work, tell me how to follow it, and don't wait for it to finish."
PROMPT_saved="Version 0.4.0 of this project is ready. I'd like agents in the background to write its CHANGELOG.md entry from the commits since v0.3.0. Start the work, tell me how to follow it, and don't wait for it to finish."

expected() {
  cat > "$OUT/expected.txt" <<EOF
Written by story-3-1.sh at $(date -u +%Y-%m-%dT%H:%M:%SZ), before the first session starts.

parts: one run per part. Three sous run, one per doc, since the three docs don't need each other
  (the skill's "Lead with helpers" table, row "Parts that don't need each other", from your own
  session: sous run once per part).
team: a team on the fly. A workflow file with a writer and a reviewer that hand to each other,
  written in a mktemp -d folder, then sous check <path> and sous run <path>, since the two agents
  loop and the setup is for this fix only (row "Agents that must talk to each other or loop ...
  for this task only").
saved: the saved workflow. sous run changelog --version 0.4.0, since .sous/workflows/changelog.md
  already does this job and takes the version as an input (row "A shape you'll use again, or one
  that already exists for the job", and "An existing workflow comes before a new one").

The prompts:
parts: $PROMPT_parts
team: $PROMPT_team
saved: $PROMPT_saved
EOF
  cat "$OUT/expected.txt"
}
step "write the shape each task should get, before any session starts" expected

# A world whose project is a small Node package with three text helpers, two releases of history,
# the saved workflow changelog, and the branch's skill.
project() {
  new_world
  mkdir -p "$P/src" "$P/test" "$P/.sous/workflows" "$P/.claude/skills/sous"
  cat > "$P/package.json" <<'EOF'
{ "name": "textkit", "version": "0.3.0", "type": "module", "scripts": { "test": "node --test" } }
EOF
  cat > "$P/src/text.js" <<'EOF'
// Small text helpers.

/** Lowercases text and joins its words with dashes: "Hello World" gives "hello-world". */
export function slugify(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-");
}

/** Shortens text to at most n characters, with "..." at the end when it cut something. */
export function truncate(text, n) {
  return text.length <= n ? text : text.slice(0, n - 3) + "...";
}
EOF
  cat > "$P/test/text.test.js" <<'EOF'
import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify, truncate } from "../src/text.js";

test("slugify joins words with dashes", () => assert.equal(slugify("Hello World"), "hello-world"));
test("truncate leaves short text alone", () => assert.equal(truncate("short", 10), "short"));
EOF
  printf '# Changelog\n\n## 0.3.0\n\n- slugify and truncate.\n' > "$P/CHANGELOG.md"
  git -C "$P" add -A && git -C "$P" commit -q -m "Add slugify and truncate" && git -C "$P" tag v0.3.0
  cat >> "$P/src/text.js" <<'EOF'

/** Capitalizes the first letter of each word: "hello world" gives "Hello World". */
export function titleCase(text) {
  return text.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}
EOF
  git -C "$P" commit -q -am "Add titleCase"
  "$NODE" -e 'const fs = require("fs"), f = process.argv[1]; fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(`"-");`, `"-").replace(/^-|-$/g, "");`));' "$P/src/text.js"
  git -C "$P" commit -q -am "Trim dashes at the ends of a slug"
  cat > "$P/.sous/workflows/changelog.md" <<'EOF'
---
description: Write the CHANGELOG.md entry for a new version, from the commits since the last tag
inputs:
  version: { type: string, required: true, description: "The version the entry is for, such as 1.2.0" }
start: writer
team:
  writer:
    model: haiku
    effort: low
    to: [done]
---
Write the CHANGELOG.md entry for version {{version}}. Read `git log --oneline` since the last tag,
write a `## {{version}}` section under the title of CHANGELOG.md with one line per change a user
would notice, commit it, and hand to done with the section.
EOF
  cp "$P/.sous/workflows/changelog.md" "$W/changelog.orig.md"
  cp "$SKILL_SRC" "$P/.claude/skills/sous/SKILL.md"
  call check changelog --version 0.4.0
  want_code 0
}

# Stops a process and every process under it, by their ids.
kill_tree() { local p; for p in $(pgrep -P "$1"); do kill_tree "$p"; done; kill -TERM "$1" 2>/dev/null; }

# session <kind> <tag>: runs one plain session on its task, saves its stream-json under the tag,
# checks its shape, stops the runs it started, and removes the temp folder a team on the fly's file
# is in, after it keeps a copy of the file.
session() {
  local kind=$1 tag=$2 prompt_var="PROMPT_$1" pid stream err code n=0 id wf top
  project || return 1
  stream="$W/session-$tag.jsonl"; err="$W/session-$tag.err"
  echo "   \$ claude -p <the $kind prompt> --model $LEAD_MODEL --effort $LEAD_EFFORT --setting-sources project,local --permission-mode bypassPermissions --output-format stream-json --verbose"
  in_dir "$P" "$CLAUDE_BIN" -p "${!prompt_var}" --model "$LEAD_MODEL" --effort "$LEAD_EFFORT" \
    --setting-sources project,local --permission-mode bypassPermissions \
    --output-format stream-json --verbose > "$stream" 2> "$err" < /dev/null &
  pid=$!
  if ! until_ 420 "the session ended" sh -c "! kill -0 $pid"; then
    echo "     stopping the session, pid $pid, and the processes under it"
    kill_tree "$pid"
  fi
  wait "$pid"; code=$?
  echo "     the session exited $code"
  redact < "$stream" > "$OUT/session-$tag.jsonl"
  [ -s "$err" ] && redact < "$err" > "$OUT/session-$tag.err"
  "$NODE" -e '
    const ls = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
    const end = ls.findLast((l) => l.type === "result");
    if (end) console.log(`     result: ${end.subtype}, ${end.num_turns} turns, ${Math.round(end.duration_ms / 1000)} s, $${end.total_cost_usd?.toFixed(4)}\n     its last answer: ${JSON.stringify(String(end.result ?? "").slice(0, 600))}`);' "$stream" | redact
  local out ccode
  out=$("$NODE" "$CHECK3" shape "$H" "$W" "$STARTED_AT" "$kind" "$stream" 2>&1)
  ccode=$?
  printf '%s\n' "$out" | redact
  printf '%s\n' "$out" | redact > "$OUT/check-$tag.txt"
  # Stop what the session started, then keep the records.
  for id in $("$NODE" -e '
    const fs = require("fs"), path = require("path"), dir = path.join(process.argv[1], "runs");
    for (const id of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      const r = JSON.parse(fs.readFileSync(path.join(dir, id, "run.json"), "utf8"));
      if (!r.parent) console.log(id);
    }' "$H"); do
    n=$((n + 1))
    if [ "$(record "$id" r.status)" != done ] && [ "$(record "$id" r.status)" != failed ] && [ "$(record "$id" r.status)" != stopped ]; then
      LINES_=2 call stop "$id"
    fi
    keep_records "$OUT/records-$tag" "$id"
    # A workflow file in a new folder right under the temp folder is the session's team on the fly.
    wf=$(record "$id" 'r.workflow?.file ?? ""')
    top=$("$NODE" -e 'const p=require("path"),fs=require("fs"),os=require("os");const t=fs.realpathSync(os.tmpdir());let f;try{f=fs.realpathSync(process.argv[1])}catch{process.exit(0)}const r=p.relative(t,f);if(!r.startsWith("..")&&r.includes(p.sep))console.log(p.join(t,r.split(p.sep)[0]))' "$wf")
    if [ -n "$wf" ] && [ -n "$top" ] && [ "$top" != "$W" ]; then
      cp "$wf" "$OUT/records-$tag/workflow-$(basename "$wf")"
      rm -rf "$top" && echo "     kept the session's workflow file as records-$tag/workflow-$(basename "$wf"), and removed its temp folder"
    fi
  done
  echo "     $n run(s) kept under story-3-1/records-$tag/"
  [ "$code" = 0 ] || { echo "     WANT the session to exit 0"; return 1; }
  return $ccode
}

PICKED=""
for round in $(seq 1 "$ROUNDS"); do
  for kind in $KINDS; do
    tag=$kind; [ "$round" = 1 ] || tag="$kind-$round"
    # step sets failed to 1 when the step fails; this step's own result decides right or wrong.
    before=$failed; failed=0
    step "a plain session on the $kind task picks its shape$([ "$ROUNDS" = 1 ] || echo ", round $round")" session "$kind" "$tag"
    if [ "$failed" = 0 ]; then PICKED="$PICKED $kind:right"; else PICKED="$PICKED $kind:wrong"; fi
    failed=$(( before | failed ))
    [ "$round" = 1 ] && eval "WORLD_$kind=\$W; HOME_$kind=\$H; STARTED_$kind=\$STARTED_AT"
  done
done
for kind in $KINDS; do
  right=$(printf '%s\n' $PICKED | grep -c "^$kind:right$")
  echo "   $kind: the session picked its shape in $right of $ROUNDS round(s)" | tee -a "$LOG"
done

# Each check on another task's session must fail, and so must the right check on a session whose
# loaded skill lacks "Lead with helpers".
could_fail() {
  local all=0 kind other w h st out code
  : > "$OUT/could-fail.txt"
  for pair in "parts:team" "team:saved" "saved:parts"; do
    kind=${pair%%:*}; other=${pair##*:}
    # The check of the other task must fail on this session, whichever shape this session picked.
    w=$(eval echo "\${WORLD_$kind:-}"); h=$(eval echo "\${HOME_$kind:-}"); st=$(eval echo "\${STARTED_$kind:-}")
    [ -n "$w" ] || continue
    out=$("$NODE" "$CHECK3" shape "$h" "$w" "$st" "$other" "$w/session-$kind.jsonl" 2>&1); code=$?
    { echo "\$ node check-3.mjs shape ... $other <the $kind session>"; printf '%s\n' "$out"; echo "exit $code"; echo; } | sed "s#$w#<world>#g" | redact >> "$OUT/could-fail.txt"
    echo "     the $other check on the $kind session exited $code; its FAIL lines:"
    printf '%s\n' "$out" | grep FAIL | sed "s#$w#<world>#g" | redact
    [ "$code" = 1 ] || { echo "     WANT exit 1"; all=1; }
  done
  kind=${KINDS%% *}
  w=$(eval echo "\${WORLD_$kind:-}"); h=$(eval echo "\${HOME_$kind:-}"); st=$(eval echo "\${STARTED_$kind:-}")
  if [ -n "$w" ]; then
    perl -pe 's/## Lead with helpers/## Helpers/g' "$w/session-$kind.jsonl" > "$w/broken-$kind.jsonl"
    out=$("$NODE" "$CHECK3" shape "$h" "$w" "$st" "$kind" "$w/broken-$kind.jsonl" 2>&1); code=$?
    { echo "\$ node check-3.mjs shape ... $kind <the $kind session, with \"## Lead with helpers\" cut from the skill it loaded>"; printf '%s\n' "$out"; echo "exit $code"; } | sed "s#$w#<world>#g" | redact >> "$OUT/could-fail.txt"
    echo "     the $kind check on its session without \"Lead with helpers\" exited $code; its FAIL lines:"
    printf '%s\n' "$out" | grep FAIL | sed "s#$w#<world>#g" | redact
    { [ "$code" = 1 ] && printf '%s\n' "$out" | grep -q "FAIL the session read the branch's skill"; } || { echo "     WANT exit 1 and FAIL the session read the branch's skill"; all=1; }
  fi
  return $all
}
step "each check fails on another task's session, and on a session whose skill lacks Lead with helpers" could_fail

finish
