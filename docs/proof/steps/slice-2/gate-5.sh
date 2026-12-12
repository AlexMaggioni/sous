#!/usr/bin/env bash
# Gate 5: after the run, `git status` in the worktree shows no artifact, and the run's result lists
# each artifact and each script's outcome.
#
# The run works in a worktree (the default place). The project has a setup script, and its own
# .sous/.gitignore names only notes.md, so nothing but sous's .sous/out/.gitignore keeps the output
# folders out of git. The steps:
#   write  an agent step that saves report.md. Its handoff script check.sh fails at its first run
#          and passes after, and prints `git status` while report.md sits in the output folder.
#   pack   a script step that saves summary.json (with a schema) and extra.txt (not declared) in
#          $SOUS_OUT, and prints `git status` while they sit there.
#   probe  a script step that exits 3, with on_fail to last.
#   last   an agent step with the inputs write/report.md and pack/summary.json, that saves final.md.
# After the run, `git status --porcelain` in the worktree must be empty, `--ignored` must show no
# artifact and no .sous/out/<run>/ (decision 77), and no artifact may be anywhere in the worktree.
# The result of `wait --json` must list every file of every entry's out/ in the run's folder, with
# its path and size, and every script that ran (setup, both handoff runs, both script steps) with
# its exit code.
#
# H is the harness of the agent steps, Claude Code by default.
#
#   bash docs/proof/steps/slice-2/gate-5.sh
#   H=codex bash docs/proof/steps/slice-2/gate-5.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa2/packages/engine/dist/dev.js"}
H=${H:-claude}
GATE=5
if [ "$H" != claude ]; then NAME=gate-5-$H; fi
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"
echo "harness: $H"

LINE=REPORT-$RANDOM$RANDOM
COUNT=$WORLD/check-count
printf 'notes.md\n' >"$PROJECT/.sous/.gitignore"
printf '{ "setup": ".sous/scripts/setup.sh" }\n' >"$PROJECT/.sous/config.json"
cat >"$PROJECT/.sous/scripts/setup.sh" <<'EOF'
#!/usr/bin/env bash
echo "setup ran in $SOUS_FOLDER"
EOF
cat >"$PROJECT/.sous/scripts/check.sh" <<EOF
#!/usr/bin/env bash
# Fails at its first run, passes after. Prints git status while the agent's file is in its output folder.
echo "output folder: \$SOUS_OUT"
ls "\$SOUS_OUT"
echo "git status --porcelain:"
git status --porcelain
echo "git status --porcelain --ignored:"
git status --porcelain --ignored
n=\$(cat "$COUNT" 2>/dev/null || echo 0)
echo \$((n + 1)) >"$COUNT"
if [ "\$n" -eq 0 ]; then echo "CHECK-FAILED on purpose, the first time. Call handoff again."; exit 1; fi
echo "check passed"
EOF
chmod +x "$PROJECT/.sous/scripts/setup.sh" "$PROJECT/.sous/scripts/check.sh"
echo "the project" >"$PROJECT/README.md"
cat >"$PROJECT/.sous/workflows/clean.yaml" <<EOF
name: clean
steps:
  - id: write
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    outputs:
      report.md: The one line $LINE.
    handoff:
      - .sous/scripts/check.sh
    prompt: |
      Save report.md in the folder this message names, with the one line its description gives. Change no other file. Then call the tool handoff with the message "Report saved." If the reply says the handoff did not go through, call handoff again with the same message. Do nothing else.
  - id: pack
    run: |
      printf '{"files": 1}' >"\$SOUS_OUT/summary.json"
      echo "a file the step does not declare" >"\$SOUS_OUT/extra.txt"
      echo "git status --porcelain:"
      git status --porcelain
      echo "git status --porcelain --ignored:"
      git status --porcelain --ignored
    outputs:
      summary.json:
        description: The count of files.
        schema:
          type: object
          required: [files]
          properties:
            files: { type: integer }
  - id: probe
    run: echo "probe failed on purpose"; exit 3
    on_fail: last
  - id: last
    harness: $H
    model: $(model_of "$H")
    effort: $EFFORT
    inputs: [write/report.md, pack/summary.json]
    outputs:
      final.md: The one line FINAL.
    prompt: |
      Save final.md in the folder this message names, with the one line FINAL. Change no other file. Then call the tool handoff with the message "Final saved." Do nothing else.
EOF
commit_project clean
cp "$PROJECT/.sous/workflows/clean.yaml" "$PROJECT/.sous/scripts/check.sh" "$PROJECT/.sous/config.json" "$EVIDENCE/"

check "sous check passes the workflow" sous check clean
start_run clean || finish
wait_run "$RUN"
keep_run run
echo "$WAITED" >"$EVIDENCE/wait.json"
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "wait exit code" "$WAIT_CODE" 0

folder=$(jq -r .folder "$RUN_DIR/run.json")
same "the run works in a worktree" "$(jq -r .place "$RUN_DIR/run.json")" worktree
note "the worktree: $folder"

# git status in the worktree after the run.
porcelain=$(git -C "$folder" status --porcelain)
ignored=$(git -C "$folder" status --porcelain --ignored)
{
  echo "git status --porcelain:"
  echo "$porcelain"
  echo "git status --porcelain --ignored:"
  echo "$ignored"
  echo "find .sous:"
  (cd "$folder" && find .sous | sort)
} | tee "$EVIDENCE/git-status-after.txt"
same "git status --porcelain in the worktree" "$porcelain" ""
for name in report.md summary.json extra.txt final.md "out/$RUN"; do
  lacks "git status --ignored shows no $name" <(echo "$ignored") "$name"
done
check "the run's .sous/out/$RUN is gone (decision 77)" test ! -e "$folder/.sous/out/$RUN"
same "no artifact anywhere in the worktree" "$(cd "$folder" && find . -path ./.git -prune -o \( -name report.md -o -name summary.json -o -name extra.txt -o -name final.md \) -print)" ""

# While the files sat in the output folders, git status showed none of them.
check_s=$RUN_DIR/steps/write/1/scripts.jsonl
pack_s=$RUN_DIR/steps/pack/1/scripts.jsonl
has "check.sh saw report.md in the output folder" <(jq -r .output "$check_s" | head -20) "report.md"
# Each line of scripts.jsonl is one run of the script. Between its two headers is `git status --porcelain`.
status_between='.output | split("\n") | .[(index("git status --porcelain:") + 1):index("git status --porcelain --ignored:")] | join("|")'
same "check.sh's git status --porcelain at each of its two runs" "$(jq -r "$status_between" "$check_s" | tr '\n' '#')" "##"
same "pack's git status --porcelain while its files sat in \$SOUS_OUT" "$(jq -r "$status_between" "$pack_s" | tr '\n' '#')" "#"

# The result lists every artifact: each file of each entry's out/ in the run's folder.
jq -c '.artifacts[]' <<<"$WAITED"
on_disk=$(cd "$RUN_DIR/steps" && find . -path '*/out/*' -type f | sed 's#^\./##' | while read -r f; do
  step=${f%%/*}
  rest=${f#*/}
  echo "$step.${rest%%/*} ${f##*/}"
done | sort | tr '\n' '|')
same "the files in the run's folder" "$on_disk" "last.1 final.md|pack.1 extra.txt|pack.1 summary.json|write.1 report.md|"
same "the artifacts in the result" "$(jq -r '.artifacts[] | .entry + " " + .file' <<<"$WAITED" | sort | tr '\n' '|')" "$on_disk"
while IFS=$'\t' read -r entry file path bytes; do
  check "$entry $file: its path is in the run's folder and exists" test -f "$path" -a "${path#"$RUN_DIR"/steps/}" != "$path"
  same "$entry $file: its bytes" "$bytes" "$(wc -c <"$path" | tr -d ' ')"
done < <(jq -r '.artifacts[] | [.entry, .file, .path, (.bytes|tostring)] | @tsv' <<<"$WAITED")
same "the artifacts are in the order of their at" "$(jq -r '[.artifacts[].at] == ([.artifacts[].at] | sort)' <<<"$WAITED")" true

# The result lists every script that ran, with its outcome.
jq -c '.scripts[]' <<<"$WAITED"
same "the scripts in the result" "$(jq -r '.scripts[] | [.entry, .phase, .code] | map(tostring) | join(" ")' <<<"$WAITED" | tr '\n' '|')" " setup 0|write.1 handoff 1|write.1 handoff 0|pack.1 step 0|probe.1 step 3|"
same "the commands of setup and the handoff script" "$(jq -r '.scripts[] | select(.phase=="setup" or .phase=="handoff") | .command' <<<"$WAITED" | sort -u | tr '\n' '|')" ".sous/scripts/check.sh|.sous/scripts/setup.sh|"
same "scripts.jsonl lines in the run's folder" "$(cat "$RUN_DIR"/steps/*/*/scripts.jsonl | wc -l | tr -d ' ')" 4
same "the result's codes match scripts.jsonl" "$(for e in write pack probe; do jq -r .code "$RUN_DIR/steps/$e/1/scripts.jsonl"; done | tr '\n' ' ')" "$(jq -r '.scripts[] | select(.entry != "") | .code' <<<"$WAITED" | tr '\n' ' ')"
has "the setup ran in the worktree" <(jq -r 'select(.kind=="script" and .phase=="setup") | .command' "$RUN_DIR/events.jsonl") ".sous/scripts/setup.sh"
has "the run's result is the last step's message" <(jq -r .result <<<"$WAITED") "Final saved."

finish
