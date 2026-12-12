# Plan: add a README that says what this project is

## What I found

- The repository has no commits yet and no source files. Its only content is `.sous/` (workflows, agents, notes, and `scripts/tests.sh`).
- There is no `package.json`, no source tree, and no docs. Nothing in the repo says what the project is.
- `.sous/scripts/tests.sh` has no npm test script to run. It falls back to `git diff --check`.

## Gap that blocks an accurate README

The README has to say what the project is. The repo does not show that, so the text would be a guess. Before the implement step, the approver needs to supply a short statement of purpose, for example:

- one sentence on what the project does and for whom,
- the main parts or commands, if any exist,
- the status (idea, prototype, or in use).

If the approver gives no statement, the fallback is a minimal README: the project name (the folder name), a one-line note that the project has no code yet, and a line that says the description will be added. This fallback is accurate but thin.

## Steps

1. **Collect the project statement.** The approver sends the purpose statement described above, or chooses the minimal fallback.
   - Files changed: none.
   - Test: the approver's note names a purpose or picks the fallback.

2. **Write `README.md` at the repository root.** Use sentence case headings. Write plain prose with no em dashes, no decorative emojis, and straight quotes. Structure:
   - `# <project name>` as the title.
   - One to three sentences that state what the project is and does, taken from step 1.
   - A "Status" line with the status from step 1.
   - A "Layout" or "Usage" section only if step 1 names parts or commands. Do not invent commands.
   - Files changed: `README.md` (new file).
   - Test: `test -s README.md` succeeds, and `git diff --check` passes. Run `.sous/scripts/tests.sh` and expect it to pass, since the only change is a new file with no whitespace errors.

3. **Check the README against the source.** Read the README once more. Every claim must come from step 1 or from a file in the repo. Remove any sentence that could appear unchanged in another project's README.
   - Files changed: `README.md` only if a sentence needs cutting.
   - Test: each sentence in `README.md` maps to the statement from step 1, or to a file in the repo.

4. **Commit on the current branch.** Stage only `README.md`. Do not stage `.sous/`, which is untracked run state. Commit message: "Add README describing the project", with the Co-Authored-By line from the run instructions.
   - Files changed: git history only.
   - Test: `git show --stat HEAD` lists only `README.md`.

## Out of scope

- No code, package, or test changes.
- No changes to `.sous/`.
