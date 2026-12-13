#!/usr/bin/env bash
# Story 1, gate 2: a council. One `sous run` lead, whose prompt describes a design question and asks
# for three proposals on two harnesses with different models and efforts, starts three helpers with
# `start`, each with `set` and `why`. The records show three helpers whose `team` members carry the
# harness, model and effort the lead set, and `parent.why`. The programs' own session files show
# each helper ran on the program and model it was set to.
#
# Run from the repository root, after `pnpm install` and `pnpm build`:
#   bash docs/proof/dynamic-workflows/story-1-2.sh
# It runs the built sous on the real Claude Code and Codex with the person's logins, in a scratch
# git project with its own SOUS_HOME (world.sh). The lead runs on Sonnet at low effort, and its
# prompt names the settings the helpers may use: Claude Code haiku at low or sonnet at medium, and
# Codex gpt-6-luna at low. Output goes to the terminal and to story-1-2/run.log. It exits non-zero
# when a check fails.

set -uo pipefail
source "$(cd "$(dirname "$0")" && pwd)/world.sh"
begin 2

COUNCIL="Hold a council on this design question: a small command-line tool keeps a cache of HTTP responses on disk. Should entries expire by time, by size, or both, and how does a second process that runs at the same time see the same cache? I want three proposals from three helpers that work at the same time, on two harnesses, Claude Code and Codex, with different models and efforts. Start them with your start tool as plain sessions, each with a set and a why. Use only these settings: on Claude Code, haiku at low effort or sonnet at medium effort; on Codex, $LUNA at low effort. Tell each helper to answer in at most ten lines, to read no files and run no commands, and to hand to done with its proposal. Then end your turn without a handoff to wait for them. When all three have answered, hand to done with the proposal you pick and why, and name each helper with the harness, model and effort it ran on."

council() {
  new_world
  lead 900 "$COUNCIL" || return 1
  keep_records "$OUT/records" "$RUN"
}
step "a lead on Sonnet holds a council of three helpers" council

checks() { check council "$RUN"; }
step "three helpers on two harnesses, each with the settings and the why its start call gave, and each ran on them" checks

finish
