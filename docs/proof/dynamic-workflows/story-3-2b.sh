#!/usr/bin/env bash
# Story 3, gate 2b: walk-through b of section 12, best of three, run end to end on the built sous,
# with page screenshots. The person starts it with `sous run "Best of three: get
# test/cache.test.js to pass, ..."`, the prompt of ticket 7's live walk-through
# (packages/cli/test/live/walkthroughs.test.ts), whose steps make the run repeatable. The lead, on
# Claude Code (Sonnet, low), works in its worktree. It commits a new test case, starts three
# builders of the project's agent file `builder` (Haiku, low), each in a worktree of its own, looks
# at each branch from its own folder, merges the one it keeps, and names the branches it did not
# take. Then the person runs `sous discard <lead>`, and the helpers' worktrees and branches go with
# the run's.
#
# No file holds the shape: the agent file says how one builder works, not that there are three or
# where they work. The run is the prompt alone. The checks read the records, the turns, the git
# branches and `sous status --tree --json`. `sous serve` runs on the same SOUS_HOME, and page-3.mjs
# takes the screenshots: the lead's page with its helpers, a builder's card and its own page, and
# the end.
#
# Every role runs on Claude Code in the walk-through, so this gate has no Codex form.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-3-2b.sh
# It runs the built sous on the real Claude Code with the person's login. PORT sets the server's
# port; a free one by default. It exits 0 when every check passed and 1 when one failed.

set -uo pipefail
STORY=3
here="$(cd "$(dirname "$0")" && pwd)"
source "$here/world.sh"
source "$here/walk-3.sh"

GATE=2b
OUT="$PROOF/story-3-2b"
rm -rf "$OUT"; mkdir -p "$OUT"
LOG="$OUT/run.log"
: > "$LOG"
failed=0
trap stop_all EXIT
echo "# story 3, gate 2b, commit $(git -C "$ROOT" rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee -a "$LOG"

CACHE_TEST='const assert = require("node:assert");
const { lru } = require("../src/cache.js");

// lru(size) keeps the last `size` keys used, and forgets the one used least recently.
const cache = lru(2);
cache.set("a", 1);
cache.set("b", 2);
assert.equal(cache.get("a"), 1);
cache.set("c", 3);
assert.equal(cache.get("b"), undefined);
assert.equal(cache.get("a"), 1);
console.log("cache test passes");'
NEW_CASE='assert.equal(cache.get("c"), 3);'
BUILDER='---
name: builder
model: haiku
effort: low
---
You are a builder. Your prompt names a failing test. Write the code that makes it pass, run the test with node, commit your work on your branch with git add and git commit, and then hand to done.'
TASK='Make test/cache.test.js pass: write src/cache.js. Run node test/cache.test.js. Commit on your branch. Hand to done with what you changed, in three lines at most.'
PROMPT="Best of three: get test/cache.test.js to pass, and keep the best of three tries. Do these steps in order.
1. Add the line $NEW_CASE to test/cache.test.js, right before its console.log line. Then commit it with git add and git commit, so the builders see it.
2. In one turn, start three helpers with the tool mcp__sous__start, each with name \"builder\", place \"worktree\", a why of one line, and the prompt \"$TASK\" Start no other helper.
3. End your turn without a handoff, to wait. Each result comes in a later prompt and names the helper's branch and folder. While a helper still works, end your turn again. Call no handoff before step 6, since a handoff to done ends the run and stops the helpers.
4. Once the three results are in, run these four commands in your shell for each helper, with its branch and folder: git log --oneline HEAD..<branch>, then git -C <folder> status --short, then git diff --stat HEAD...<branch>, then (cd <folder> && node test/cache.test.js).
5. Pick one helper whose test passes and whose folder has no uncommitted change, and run git merge --ff-only <its branch>.
6. Hand to done with a message whose first line is \"TOOK: <branch>\", with the branch you merged, and whose second line is \"NOT TAKEN: \" and the other two branches."

setup() {
  new_world
  mkdir -p "$P/test" "$P/.claude/agents"
  printf '%s\n' "$CACHE_TEST" > "$P/test/cache.test.js"
  git -C "$P" add test/cache.test.js && git -C "$P" commit -q -m "Add test/cache.test.js"
  printf '%s\n' "$BUILDER" > "$P/.claude/agents/builder.md"
  echo "   committed test/cache.test.js, and wrote the agent file .claude/agents/builder.md (Haiku, low)"
  call catalog
  serve_page
}
step "a project with a failing test and the agent file builder, and sous serve on its sous home" setup

begin_run() {
  start_lead "$PROMPT" || return 1
  echo "$RUN" > "$W/lead"
  until_ 420 "the lead started its three builders" helpers_are "$RUN" 3 || return 1
  call status --tree "$RUN"
}
step "the person starts it with sous run \"Best of three: ...\"" begin_run
RUN=$(cat "$W/lead" 2>/dev/null || echo "")

while_working() {
  local first
  first=$(record "$RUN" 'r.helpers[0].id')
  shot helpers "$RUN" 1-lead-with-helpers.png || return 1
  shot card "$RUN" "$first" 2-builder-card-while-working.png
}
step "the lead's page while the builders work: one line per builder, and a builder's card" while_working

ending() {
  wait_end "$RUN" || return $?
  call status --tree "$RUN"
  printf '%s\n' "$OUT_" | redact > "$OUT/tree.txt"
  in_dir "$P" sous status --tree "$RUN" --json > "$W/tree.json"
  redact < "$W/tree.json" > "$OUT/tree.json"
  local id branch
  {
    echo "\$ git log --oneline --all --graph"
    git -C "$P" log --oneline --all --graph
    for id in $(record "$RUN" '(r.helpers ?? []).map((h) => h.id).join(" ")'); do
      branch=$(record "$id" r.branch)
      echo; echo "\$ git show $branch:src/cache.js"
      git -C "$P" show "$branch:src/cache.js"
    done
  } 2>&1 | redact > "$OUT/git.txt"
  keep_records "$OUT/records" "$RUN"
  echo "     the result: $(record "$RUN" r.result | head -3 | redact)"
}
step "the run ends, and the records, the tree and the branches are kept" ending
blocked_stop

pages() {
  local all=0 taken id
  shot helpers "$RUN" 3-lead-with-helpers-done.png || all=1
  taken=$(record "$RUN" '(/^TOOK: (sous\/\S+)/m.exec(r.result ?? "") ?? [])[1]?.replace(/[.,]$/, "") ?? ""')
  for id in $(record "$RUN" '(r.helpers ?? []).map((h) => h.id).join(" ")'); do
    if [ "sous/$id" = "$taken" ]; then
      shot card "$RUN" "$id" 4-card-taken-builder.png || all=1
      shot head "$id" 5-taken-builder-page.png || all=1
    fi
  done
  shot end "$RUN" 6-end.png || all=1
  return $all
}
step "the pages at the end: the builders, the card and page of the builder the lead took, and the end" pages

checks() {
  check3 walk_b "$RUN" "$W/tree.json" | tee "$OUT/check.txt"
  local code=${PIPESTATUS[0]}
  check3 cost "$RUN" | tee "$OUT/cost.txt"
  return "$code"
}
step "the records, turns and branches show what the lead chose, and the run went as walk-through b says" checks

could_fail() {
  local all=0
  broken merge "FAIL the lead ran git merge --ff-only" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); putl(f, jsonl(f).map((l) => ({ ...l, text: l.text.replaceAll("merge --ff-only", "merge --no-ff") })));' || all=1
  broken place "FAIL builder works in a folder" \
    'const t = json(tree); t.find((r) => r.name === "builder").place = "folder"; put(tree, t);' || all=1
  broken took "FAIL the result's first line names a builder's branch" \
    'const f = path.join(run(L), "run.json"); const r = json(f); r.result = r.result.replace(/^TOOK: \S+/m, "TOOK: main"); put(f, r);' || all=1
  broken look "FAIL the lead's shell printed builder" \
    'const f = path.join(run(L), "transcripts", "agent.jsonl"); const ls = jsonl(f); const m = ls.findIndex((l) => l.kind === "toolCall" && l.text.includes("merge --ff-only")); putl(f, ls.map((l, i) => (i < m && l.kind === "toolResult" && !/^(Started the helper|Handed to)/.test(l.text) ? { ...l, text: "" } : l)));' || all=1
  broken notes "FAIL the note on" \
    'const f = path.join(run(L), "run.json"); const r = json(f); r.helpers.reverse(); put(f, r);' || all=1
  return $all
}
CHECK_ARGS=(walk_b "$RUN")
step "the check fails on records where the lead did not merge, a builder shared the folder, the result names no builder's branch, the lead's shell never showed a builder's commit, or a note's count named the helpers in another order" could_fail

# The walk-through ends with: "When the person runs `sous discard R`, the helpers' worktrees and
# branches go with the run's." gone <id...> succeeds when each run's record, worktree and branch are
# gone, and git no longer lists the worktree. It prints each one that is left.
gone() {
  local id left=0
  for id in "$@"; do
    [ -e "$H/runs/$id" ] && { echo "     left: the record of run $id"; left=1; }
    [ -e "$H/worktrees/$id" ] && { echo "     left: the worktree folder of run $id"; left=1; }
    git -C "$P" rev-parse -q --verify "refs/heads/sous/$id" >/dev/null && { echo "     left: the branch sous/$id"; left=1; }
    git -C "$P" worktree list --porcelain | grep -q "^worktree .*/worktrees/$id\$" && { echo "     left: git lists the worktree of run $id"; left=1; }
  done
  return $left
}

discarding() {
  local all=0 ids pairs pair id name line
  pairs=$(record "$RUN" '(r.helpers ?? []).map((h) => h.id + ":" + h.name).join(" ")')
  ids="$RUN"; for pair in $pairs; do ids="$ids ${pair%%:*}"; done
  echo "     the check that they are gone, before sous discard, while they are kept:"
  if gone $ids; then echo "     WANT it to fail while the run and its helpers are kept"; all=1; else echo "     it fails, as it should"; fi
  call discard "$RUN"
  printf 'exit %s\n%s\n%s\n' "$CODE_" "$OUT_" "$ERR_" | redact > "$OUT/discard.txt"
  [ "$CODE_" = 0 ] || { echo "     WANT exit 0"; all=1; }
  for pair in $pairs; do
    id=${pair%%:*}; name=${pair#*:}
    line="Its helper $name, run $id, is gone, with its worktree and its branch sous/$id."
    printf '%s\n' "$OUT_" | grep -qxF "$line" && echo "     ok   it printed \"$line\"" || { echo "     FAIL it printed \"$line\""; all=1; }
  done
  line="Run $RUN is gone, with its worktree and its branch sous/$RUN."
  printf '%s\n' "$OUT_" | grep -qxF "$line" && echo "     ok   it printed \"$line\"" || { echo "     FAIL it printed \"$line\""; all=1; }
  echo "     the check that they are gone, after sous discard:"
  if gone $ids; then echo "     ok   the lead and its three helpers have no record, worktree or branch left"; else echo "     FAIL something of the run or its helpers is left"; all=1; fi
  { echo "\$ git worktree list"; git -C "$P" worktree list; echo; echo "\$ git branch --list"; git -C "$P" branch --list; } 2>&1 | redact | sed "s#$W#<world>#g" >> "$OUT/discard.txt"
  return $all
}
step "the person runs sous discard <lead>, and the helpers' worktrees and branches go with the run's" discarding

step "sous serve stops, and its port no longer answers" stop_page
finish_walk
