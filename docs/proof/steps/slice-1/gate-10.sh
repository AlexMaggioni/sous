#!/usr/bin/env bash
# Gate 10: a step's model and effort come from the right layer, for each of the five layers, and
# `--set` wins over all.
#
# Each layer sets its own model and effort, so the value names the layer that won:
#   step      haiku                       low
#   agent     sonnet                      medium
#   workflow  opus                        high
#   project   claude-sonnet-4-6           xhigh
#   user      claude-opus-4-6             max
# Design 6.1 says the run's plan holds each step's resolved settings, and run.json holds the plan
# before the project's setup runs and before any step works. The dev command's `plan` printed that
# plan with no turn, and sous2 has no `plan`. So each layer is proved with a real `sous2 run`, with
# `--set` where the check names one, whose setup fails on purpose: both projects have a setup
# script that exits 1 while the file .sous/plan-only is in the project folder. Such a run ends
# failed with the setup's output as its reason and no entry, so no model takes a turn, and the
# script reads the plan from its run.json. Two cheap runs then show the same on a real turn, with
# the marker gone: one where only the user layer sets haiku at low, and one where the step sets
# sonnet at high and `--set` gives haiku at low. For those, run.json's plan and the model Claude
# Code reported in entry.json are checked.
#
#   bash docs/proof/steps/slice-1/gate-10.sh
SOUS=${SOUS:-"node /Users/alexmaggioni/.paradev/worktrees/sous/steps-qa12/packages/cli2/dist/cli.js"}
GATE=10
source "$(cd "$(dirname "$0")" && pwd)/lib.sh"

user_defaults() { write_config "$1"; }
user_defaults '{ "model": "claude-opus-4-6", "effort": "max" }'
# The setup of both projects: it fails while .sous/plan-only is in the project folder, so a run
# writes its plan and ends before any turn.
plan_only_setup() {
  mkdir -p "$1/.sous/scripts"
  printf '#!/usr/bin/env bash\nif [ -e "$SOUS_PROJECT/.sous/plan-only" ]; then echo "PLAN-ONLY: no turn"; exit 1; fi\necho "setup passed"\n' >"$1/.sous/scripts/plan-only.sh"
  chmod +x "$1/.sous/scripts/plan-only.sh"
}
plan_only_setup "$PROJECT"
printf '{\n  "setup": ".sous/scripts/plan-only.sh",\n  "defaults": { "model": "claude-sonnet-4-6", "effort": "xhigh" }\n}\n' >"$PROJECT/.sous/config.json"
printf -- '---\ndescription: Sets a model and an effort.\nmodel: sonnet\neffort: medium\n---\nYou are tuned.\n' >"$PROJECT/.sous/agents/tuned.md"
printf -- '---\ndescription: Sets a model only.\nmodel: claude-haiku-4-5-20251001\n---\nYou are half set.\n' >"$PROJECT/.sous/agents/half.md"
cat >"$PROJECT/.sous/workflows/layers.yaml" <<'EOF'
name: layers
defaults: { model: opus, effort: high }
steps:
  - id: s-step
    agent: tuned
    model: haiku
    effort: low
    prompt: The step sets both.
  - id: s-agent
    agent: tuned
    prompt: The agent file sets both.
  - id: s-workflow
    prompt: The workflow's defaults set both.
  - id: s-mixed
    agent: half
    prompt: The agent file sets the model, and the workflow's defaults the effort.
EOF
cat >"$PROJECT/.sous/workflows/bare.yaml" <<'EOF'
name: bare
steps:
  - id: s-project
    prompt: The project's defaults set both.
EOF
cat >"$PROJECT/.sous/workflows/setstep.yaml" <<'EOF'
name: setstep
steps:
  - id: only
    model: sonnet
    effort: high
    prompt: Call the tool handoff with the message "SET-WON". Do nothing else.
EOF
commit_project layers
PROJECT2=$WORLD/project2
mkdir -p "$PROJECT2/.sous/workflows"
plan_only_setup "$PROJECT2"
# The user layer's project sets no defaults: its config.json names only the setup.
printf '{\n  "setup": ".sous/scripts/plan-only.sh"\n}\n' >"$PROJECT2/.sous/config.json"
git -C "$PROJECT2" init -q -b main
git -C "$PROJECT2" config user.email qa@example.com
git -C "$PROJECT2" config user.name "sous qa"
cat >"$PROJECT2/.sous/workflows/bare2.yaml" <<'EOF'
name: bare2
steps:
  - id: s-user
    prompt: Call the tool handoff with the message "USER-LAYER". Do nothing else.
EOF
git -C "$PROJECT2" add -A
git -C "$PROJECT2" commit -q --no-gpg-sign -m bare2
mkdir -p "$EVIDENCE/project/.sous/workflows" "$EVIDENCE/project/.sous/agents" "$EVIDENCE/project2"
cp "$PROJECT/.sous/config.json" "$EVIDENCE/project/.sous/"
cp "$PROJECT/.sous/workflows/"*.yaml "$EVIDENCE/project/.sous/workflows/"
cp "$PROJECT/.sous/agents/"*.md "$EVIDENCE/project/.sous/agents/"
cp "$PROJECT2/.sous/workflows/bare2.yaml" "$PROJECT2/.sous/config.json" "$EVIDENCE/project2/"
cp "$PROJECT/.sous/scripts/plan-only.sh" "$EVIDENCE/"
cp "$SOUS_HOME/config.json" "$EVIDENCE/user-config.json"

# plan_of <dir> <file> <run args...>: starts a run in <dir> with the marker in place, waits until
# its setup fails, checks that no step was entered, and keeps the plan of its run.json in the
# evidence as <file>.
plan_of() {
  local dir=$1 file=$2 saved=$PROJECT
  shift 2
  touch "$dir/.sous/plan-only"
  PROJECT=$dir
  start_run "$@" 2>"$EVIDENCE/$file.err"
  local code=$?
  [ -s "$EVIDENCE/$file.err" ] || rm -f "$EVIDENCE/$file.err"
  same "run $* exit code" "$code" 0
  if [ $code -eq 0 ]; then
    wait_run "$RUN"
    jq '.plan' "$RUN_DIR/run.json" >"$EVIDENCE/$file"
    same "run $*: it failed" "$(jq -r .status <<<"$WAITED")" failed
    has "run $*: its reason is the setup's output" <(jq -r '.reason // ""' <<<"$WAITED") "PLAN-ONLY: no turn"
    same "run $*: no step was entered" "$(jq -r 'select(.kind=="entered") | .entry' "$RUN_DIR/events.jsonl" | wc -l | tr -d ' ')" 0
    sous discard "$RUN" >/dev/null 2>&1 || echo "--   discard $RUN failed"
  fi
  PROJECT=$saved
  rm -f "$dir/.sous/plan-only"
}
# setting <plan file> <step> : "model/effort"
setting() { jq -r --arg id "$2" '.steps[] | select(.id==$id) | .settings.model + "/" + .settings.effort' "$EVIDENCE/$1"; }

echo
echo "== the five layers"
plan_of "$PROJECT" plan-layers.json layers
same "the step layer wins" "$(setting plan-layers.json s-step)" "haiku/low"
same "the agent layer wins" "$(setting plan-layers.json s-agent)" "sonnet/medium"
same "the workflow layer wins" "$(setting plan-layers.json s-workflow)" "opus/high"
same "a model from the agent, an effort from the workflow" "$(setting plan-layers.json s-mixed)" "claude-haiku-4-5-20251001/high"
plan_of "$PROJECT" plan-bare.json bare
same "the project layer wins" "$(setting plan-bare.json s-project)" "claude-sonnet-4-6/xhigh"
plan_of "$PROJECT2" plan-bare2.json bare2
same "the user layer wins" "$(setting plan-bare2.json s-user)" "claude-opus-4-6/max"

echo
echo "== --set over all"
plan_of "$PROJECT" plan-layers-set.json layers --set model=claude-sonnet-5 --set effort=low
for id in s-step s-agent s-workflow s-mixed; do
  same "--set wins at $id" "$(setting plan-layers-set.json "$id")" "claude-sonnet-5/low"
done
plan_of "$PROJECT" plan-layers-set-one.json layers --set s-step.model=fable --set s-agent.effort=max
same "--set s-step.model wins over the step" "$(setting plan-layers-set-one.json s-step)" "fable/low"
same "--set s-agent.effort wins over the agent file" "$(setting plan-layers-set-one.json s-agent)" "sonnet/max"
same "a --set of other steps leaves s-workflow" "$(setting plan-layers-set-one.json s-workflow)" "opus/high"
plan_of "$PROJECT" plan-bare-set.json bare --set model=opus --set effort=medium
same "--set wins over the project layer" "$(setting plan-bare-set.json s-project)" "opus/medium"
plan_of "$PROJECT2" plan-bare2-set.json bare2 --set model=sonnet --set effort=low
same "--set wins over the user layer" "$(setting plan-bare2-set.json s-user)" "sonnet/low"
plan_of "$PROJECT2" plan-bare2-set-effort.json bare2 --set effort=high
same "a --set of effort alone leaves the user layer's model" "$(setting plan-bare2-set-effort.json s-user)" "claude-opus-4-6/high"

echo
echo "== a real turn on the user layer"
user_defaults '{ "model": "haiku", "effort": "low" }'
cp "$SOUS_HOME/config.json" "$EVIDENCE/user-config-for-the-runs.json"
PROJECT_SAVED=$PROJECT
PROJECT=$PROJECT2
start_run bare2 || finish
wait_run "$RUN"
keep_run run-user-layer
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "run.json's plan takes the user layer" "$(jq -r '.plan.steps[] | select(.id=="s-user") | .settings.model + "/" + .settings.effort' "$RUN_DIR/run.json")" "haiku/low"
model=$(entry_field s-user/1 .model)
note "Claude Code reported the model $model"
check "Claude Code ran a haiku model" grep -qi haiku <<<"$model"
PROJECT=$PROJECT_SAVED

echo
echo "== a real turn where --set wins over the step"
plan_of "$PROJECT" plan-setstep-set.json setstep --set model=haiku --set effort=low
same "plan with --set" "$(setting plan-setstep-set.json only)" "haiku/low"
start_run setstep --set model=haiku --set effort=low || finish
wait_run "$RUN"
keep_run run-set
same "the run ended" "$(jq -r .status <<<"$WAITED")" done
same "run.json's plan takes --set over the step's sonnet/high" "$(jq -r '.plan.steps[] | select(.id=="only") | .settings.model + "/" + .settings.effort' "$RUN_DIR/run.json")" "haiku/low"
same "run.json's settings equal the plan's" "$(jq -c '.plan.steps[] | select(.id=="only") | .settings' "$RUN_DIR/run.json")" "$(jq -c '.steps[] | select(.id=="only") | .settings' "$EVIDENCE/plan-setstep-set.json")"
model=$(entry_field only/1 .model)
note "Claude Code reported the model $model"
check "Claude Code ran a haiku model, not sonnet" grep -qi haiku <<<"$model"

finish
