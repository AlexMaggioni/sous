# Plan: add a README that says what this project is

## What I found
- The repository has no source code and no commits yet (`git log` fails on `main`).
- The only tracked-by-sous files are under `.sous/`: the ticket workflow, agent prompts, `.sous/scripts/tests.sh`, and `.sous/notes.md` (empty).
- Nothing in the repo names the product or its purpose. The README can only state what the repo is, and that must be confirmed by the user before it ships.

## Assumption (open question for approval)
The project is a new repository that runs sous ticket workflows (plan, approve, implement, review, wrap up). The README describes it that way. If the project is meant to be something else, the approver should send the plan back with the real description.

## Steps

1. Create `README.md` at the repository root.
   - Files changed: `README.md` (new).
   - Content, in plain sentences, sentence case headings, no emojis, no em dashes, straight quotes:
     - `# <project name>` as the title. Use the folder name `sous-qa3-gate-8-bar-1` only if the approver confirms it; otherwise title it with the one-line description.
     - One paragraph: what the project is (a repository that runs sous ticket workflows in the background, with Claude Code agents).
     - "What is in the repository": a short list naming `.sous/workflows/ticket.yaml` (plan, approval, implement, review, wrap up), `.sous/workflows/wrap-up.yaml`, `.sous/agents/` (planner, implementer, reviewer), and `.sous/scripts/tests.sh` (the project's test command).
     - "Status": state that no application code exists yet and no commits have been made.
   - Test: run `git diff --check` (the test script's fallback) and `sh .sous/scripts/tests.sh` (exits 0 with the diff-check message, no npm test script). Also check by eye that every file named in the README exists: `test -f` on each path listed.
   - Test: `grep -nE '—|–|“|”|:\*\*' README.md` returns nothing (no em dashes, en dashes, curly quotes, or bold labels).

2. Leave `.sous/` untouched. The README is the only file the implementer changes.
   - Test: `git status --short` shows `?? README.md` and `?? .sous/` only, with no other changes.

3. Commit the README on `main` only if the sous run's branch rule allows it; otherwise leave it staged for the implement step. Commit message: "Add README describing the project", with the Co-Authored-By line from the run's instructions.
   - Test: `git log -1 --format=%B` shows the message and the trailer.

## Out of scope
- No code, no test framework, no changes to `.sous/`.
