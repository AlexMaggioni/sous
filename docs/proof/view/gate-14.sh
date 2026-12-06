#!/usr/bin/env bash
# Gate 14: the old page and the transcript page are gone. The README, the sous skill and the
# changelog describe the new page.
#
# Run from the repository root after `pnpm build`:  bash docs/proof/view/gate-14.sh
# Output goes to the terminal and to docs/proof/view/gate-14/run.log.

set -u
cd "$(dirname "$0")/../../.."
ROOT=$(pwd)
OUT=docs/proof/view/gate-14
mkdir -p "$OUT"
exec > >(tee "$OUT/run.log") 2>&1

FAILED=0
check() { # check "<name>" <command...>
  local name=$1; shift
  if "$@"; then echo "ok   $name"; else echo "FAIL $name"; FAILED=1; fi
}
absent() { [ ! -e "$1" ]; }
# A pattern no tracked file under packages/ matches. Prints the lines it found. git grep -E has no \b.
nowhere() { ! git grep -nE "$1" -- packages; }
# A fixed line a doc holds.
has() { grep -qF -- "$2" "$1" || { echo "     $1 lacks: $2"; return 1; }; }
lacks() { ! grep -nE -- "$2" "$1"; }

echo "# gate 14, commit $(git rev-parse --short HEAD), $(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "## The old page's files are gone"
for f in packages/cli/src/page.ts packages/cli/src/graph.ts packages/cli/page packages/cli/test/page.test.ts \
         packages/cli/test/page-place.test.ts packages/cli/test/live/page.ts packages/cli/dist/page.js packages/cli/dist/graph.js; do
  check "$f does not exist" absent "$f"
done
check "git tracks no file named page.ts or graph.ts, and nothing in a page/ folder of the cli" \
  bash -c '! git ls-files packages | grep -E "(^|/)(page|graph)\.ts$|^packages/cli/page/"'

echo "## No file under packages/ names them"
check "no import of ./page.js or ./graph.js" nowhere '(\./|/src/)(page|graph)\.(js|ts)([^a-zA-Z]|$)'
check "no mention of page.ts or graph.ts" nowhere '(^|[^a-zA-Z_-])(page|graph)\.ts([^a-zA-Z]|$)'
check "no mention of the page folder's page/page.js or page/page.css" nowhere 'page/page\.(js|css)'
check "no transcript page" nowhere '[Tt]ranscript page|transcriptPage|renderTranscript'
check "the cli package's files list has no page folder" node -e '
  const files = require("./packages/cli/package.json").files;
  console.log("     files: " + JSON.stringify(files));
  process.exit(files.includes("page") ? 1 : 0);'

echo "## The tests: old addresses answer the new page, --new-page exits 2, no page folder ships"
check "serve-page.test.ts" bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/serve-page.test.ts'
check "pack.test.ts" bash -c 'cd packages/cli && node ../../test/with-temp-home.mjs ../../node_modules/.bin/tsx --test test/pack.test.ts'
check "serve-page.test.ts holds the old-address test and the --new-page test" \
  bash -c 'grep -q "test(\"the old page.s addresses answer the new page\"" packages/cli/test/serve-page.test.ts &&
           grep -q "for (const path of \[\"page.js\", \"page.css\", \"runs/r-old1/members/builder\"\])" packages/cli/test/serve-page.test.ts &&
           grep -q "test(\"sous serve --new-page exits 2 as an unknown flag\"" packages/cli/test/serve-page.test.ts &&
           grep -q "assert.equal(refused.code, 2" packages/cli/test/serve-page.test.ts'
check "pack.test.ts holds the no-page-folder test" \
  grep -q 'test("the cli package publishes no page folder"' packages/cli/test/pack.test.ts

echo "## The built command, by hand: old addresses answer index.html, --new-page exits 2"
by_hand() {
  local tmp; tmp=$(mktemp -d "${TMPDIR:-/tmp}/gate14.XXXXXX")
  mkdir -p "$tmp/home" "$tmp/sous" "$tmp/project"
  git -C "$tmp/project" init -q
  ( cd "$tmp/project" && HOME="$tmp/home" SOUS_HOME="$tmp/sous" exec node "$ROOT/packages/cli/dist/cli.js" serve --no-open --port 0 ) > "$tmp/serve.out" 2>&1 &
  local pid=$! url="" ok=0 i
  for i in $(seq 1 100); do url=$(grep -oE 'http://127\.0\.0\.1:[0-9]+/' "$tmp/serve.out" | head -n 1); [ -n "$url" ] && break; sleep 0.1; done
  if [ -z "$url" ]; then echo "     sous serve printed no address"; cat "$tmp/serve.out"; ok=1; fi
  if [ -n "$url" ]; then
    curl -s "$url" > "$tmp/index.html"
    for path in page.js page.css runs/r1/members/builder; do
      local got; got=$(curl -s -o "$tmp/body" -w '%{http_code} %{content_type}' "$url$path")
      echo "     GET /$path -> $got"
      if [ "$got" != "200 text/html; charset=utf-8" ] || ! cmp -s "$tmp/body" "$tmp/index.html"; then echo "     /$path is not the page's index.html"; ok=1; fi
    done
  fi
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  ( cd "$tmp/project" && HOME="$tmp/home" SOUS_HOME="$tmp/sous" node "$ROOT/packages/cli/dist/cli.js" serve --no-open --port 0 --new-page ) > "$tmp/flag.out" 2>&1
  local code=$?
  echo "     sous serve --new-page -> exit $code: $(cat "$tmp/flag.out")"
  [ "$code" = 2 ] && grep -q "Unknown flag --new-page" "$tmp/flag.out" || ok=1
  rm -rf "$tmp"
  return $ok
}
check "dist/cli.js serve" by_hand

echo "## The docs describe the new page"
R=README.md; S=packages/cli/skill/sous/SKILL.md; C=CHANGELOG.md
check "README: serve in the quick start" has $R 'sous serve                              # a page to watch and answer the runs'
check "README: the sidebar's two modes" has $R 'has two modes. Run has Home, which lists what needs you first, Start a run, and the runs, grouped'
check "README: Build" has $R 'by project or by status. Build shows the workflows, agents, skills and MCP servers of your projects'
check "README: the run's page" has $R "- A run's page is its team as a graph, with the thread beside it. The thread folds to a thin rail,"
check "README: the box" has $R '- The box under the thread answers a question, approves, or sends the work back with a note. Else'
check "README: the card and Join" has $R "- A member's card has Message and Join. Join opens \`sous join\` in paradev, Terminal, iTerm or"
check "README: Start" has $R '- Start begins the three sizes of run: one session from a prompt, a team from agent names, or a'
check "README: avatars" has $R '- Each agent has an avatar, a shape in a muted color, on the graph, in the thread and in the'
check "README: sizes and themes" has $R 'The page works at 1440 pixels wide and on a phone, in light and dark.'
check "README: the view package" has $R '| [`packages/view`](packages/view) | the page `sous serve` sends, in React.'
check "skill: the page" has $S '`sous serve` opens a page in the browser where the user sees each run, answers, approves, sends'
check "skill: the page's actions" has $S 'the work back, stops, resumes and joins a member. When a run waits for the user, give them that'
check "changelog: The page section of 0.2.0" bash -c "awk '/^## /{n++} n==1' $C | grep -qx '### The page'"
check "changelog: serve" has $C '- `sous serve` opens a page of the runs in the browser. Its sidebar has two modes. Run has Home,'
check "changelog: the run's page" has $C "- A run's page is its team as a graph, with the thread beside it, which folds to a thin rail. The"
check "changelog: the box" has $C '- The box answers a question, approves, sends the work back with a note, or writes to one member,'
check "changelog: Join" has $C "- A member's card has Message and Join. Join opens \`sous join <run> <member>\` in paradev,"
check "changelog: Start" has $C '- Start begins a run of each size, in the folder `sous serve` started in or in the project of an'
check "changelog: the agent page" has $C "- An agent's page shows its avatar, model, effort, tools, MCP servers, the workflows that use it,"
check "changelog: no transcript page" has $C "- There is no page for a member's transcript. The page works at 1440 pixels wide and on a phone,"

echo "## The old page's words are gone from the docs"
for f in $R $S packages/cli/README.md; do
  check "$f: no member's transcript page, no three groups, no SVG graph" \
    lacks "$f" "each member's transcript|a member's transcript|transcript page|[Tt]ranscript page|shows the runs in three groups|as an SVG graph|page/\` holds|src/page\.ts|src/graph\.ts"
done
check "changelog 0.2.0: the old serve line is gone" \
  bash -c "! awk '/^## /{n++} n==1' $C | grep -nE \"each member's transcript, and a box|a page of the runs with each run's thread\""

if [ "$FAILED" = 0 ]; then echo "gate 14: every check passed"; else echo "gate 14: a check failed"; fi
exit "$FAILED"
