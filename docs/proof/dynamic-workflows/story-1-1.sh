#!/usr/bin/env bash
# Story 1, gate 1: `sous catalog` and `sous catalog --json` list both harnesses as ready with their
# models and efforts, and the workflows and agents the scratch project and the home have. A lead
# runs `sous catalog` from its own shell and names what it saw in its reply.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-1-1.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). The lead runs on Sonnet at low effort. Output goes
# to the terminal and to docs/proof/dynamic-workflows/story-1-1/run.log. It exits non-zero when a
# check fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 1

setup() {
  new_world
  mkdir -p "$P/.sous/workflows" "$H/workflows" "$P/.claude/agents" "$P/.codex/agents"
  cat > "$P/.sous/workflows/triage.md" <<'MD'
---
description: Triage one issue and fix it when it is small
inputs:
  issue: { type: string, required: true }
start: triager
team:
  triager:
    to: [fixer, done]
  fixer:
    to: [done]
---
Triage the issue {{issue}}.
MD
  cat > "$H/workflows/nightly.md" <<'MD'
---
description: A nightly summary of what changed
team:
  summarizer:
    to: [done]
---
Summarize what changed today.
MD
  printf -- '---\nname: scout\ndescription: Looks around the project and reports\nmodel: haiku\neffort: low\n---\nYou look around and report.\n' > "$P/.claude/agents/scout.md"
  printf 'name = "linter"\ndescription = "Reads a diff and names style problems"\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = "low"\ndeveloper_instructions = "You read a diff and name style problems."\n' > "$P/.codex/agents/linter.toml"
  echo "     the project has the workflow triage, the agent scout (.claude) and the agent linter (.codex); the sous home has the workflow nightly"
}
step "a scratch project with a workflow and two agents, and a sous home with a workflow" setup

catalog() {
  LINES_=60 call catalog
  want_code 0 || return 1
  printf '%s\n' "$OUT_" > "$W/catalog.txt"
  redact < "$W/catalog.txt" > "$OUT/catalog.txt"
  LINES_=0 call catalog --json
  want_code 0 || return 1
  printf '%s\n' "$OUT_" > "$W/catalog.json"
  redact < "$W/catalog.json" > "$OUT/catalog.json"
  echo "     saved as story-1-1/catalog.txt and story-1-1/catalog.json"
}
step "sous catalog and sous catalog --json, from the project" catalog

lead_run() {
  lead 600 "Run sous catalog in your shell. Then hand to done with a reply that names each harness it lists, whether it is ready, two of its models, and each workflow and agent it lists from this project and from the sous home." || return 1
  keep_records "$OUT/records" "$RUN"
}
step "a lead on Sonnet runs sous catalog in its shell and replies" lead_run

checks() { check catalog "$W/catalog.txt" "$W/catalog.json" "$RUN"; }
step "the catalog lists both harnesses ready, the project's and the home's files, and the lead named them" checks

finish
