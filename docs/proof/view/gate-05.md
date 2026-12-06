# Gate 5

> A member's card opens on its node, or as a sheet on a phone. Join opens `sous join` in paradev or an installed terminal app. "Copy command" copies the command, and a toast says so.

Verdict: passed. Opening a real app is the lead's QA, below. It found two faults in Join in paradev and one in the card's place on a short window, and the fixes are decisions 170 and 171.

Rerun from the repository root, after `pnpm build`:

```
bash docs/proof/view/gate-05.sh
```

The script runs the tests below and gate-05-check.ts, and writes its log to `gate-05/run.log`. Every Join click in it runs with SOUS_JOIN_LOG set, so sous serve writes the open to a file and opens no app. The check's one server with no SOUS_JOIN_LOG only answers GET /api/join-apps; nothing posts a join to it.

## Cases

| Case | Proved by | Result |
| --- | --- | --- |
| A click on a member's node opens its card beside the node, level with it, at /runs/r-7k2m/reviewer (1440x900, light and dark) | cli `test/browser/panels.test.ts`, "the member card opens beside its node or as a sheet...", desktop subtests | passed |
| On a phone (375x812) the card is a sheet at the foot of the page, the page's full width | panels.test.ts, phone subtests; cli `test/browser/phone.test.ts`, "the card is a sheet and See its messages opens the thread" | passed |
| The card shows its state, model, Message and Join | view `test/card.test.tsx`, "the reviewer card shows its state line, its model, Message and Join" | passed |
| The Join arrow opens an "Open with" menu of the apps, with "last used" on the stored one | card.test.tsx, "the Join arrow opens a menu of the apps..."; panels.test.ts (opens with no scroll) | passed |
| Picking an app posts the join with that app and stores it, and Join then uses it | card.test.tsx, "picking an app posts /runs/r-7k2m/join..."; panels.test.ts (Terminal picked, the log line ends in `join r-7k2m reviewer`) | passed |
| Join, the main button, opens `sous join r-7k2m reviewer` in paradev in the member's folder, at both sizes and themes | `gate-05-check.ts` (log line app paradev, folder the reviewer's, line `SOUS_HOME=... join r-7k2m reviewer`) | passed |
| The line sous serve opens runs this sous's `join` | cli `test/join-page.test.ts`, "a join with Terminal answers 200 and logs...", and "the logged line runs this sous..." (sh -c runs it, exits 2 for member nobody) | passed |
| Each of the four apps can be asked for (paradev, Terminal, iTerm, Ghostty), and any other app gets 400 | join-page.test.ts (terminal, iterm, ghostty, paradev joins; "No app notepad.") | passed |
| A member that cannot be joined (done, no session, held, unknown) is refused, opens nothing, and the card shows why | join-page.test.ts; card.test.tsx, "a Join with can false is disabled..." | passed |
| The Join menu lists only the apps installed on this machine | `gate-05-check.ts`: with no SOUS_JOIN_LOG, GET /api/join-apps lists paradev, Terminal and iTerm, the three found on disk here (no Ghostty) | passed |
| Copy command puts `sous join r-7k2m reviewer` on the clipboard | card.test.tsx, "Copy command writes the join command..."; `gate-05-check.ts` reads Chromium's clipboard after the click, at both sizes and themes | passed |
| A toast says "Command copied", and the menu closes | panels.test.ts (all four size and theme pairs); card.test.tsx | passed |
| With no clipboard, or one that refuses, the toast gives the command to type | view `test/join.test.tsx` (decision in PLAN's log; owner-check, stage 4) | passed |
| Join in paradev passes paradev's project for the member's folder, a worktree's main checkout or a folder outside git, and reads the workspace from `--json`. A folder paradev has no project for, or a projects list that is not JSON, fails with what happened and opens nothing | cli `test/join-paradev.test.ts`, 4 tests, with a fake paradev on PATH (decision 170) | passed |
| On a 1100x640 window the card, its Open with arrow and the Join menu stay inside the window | panels.test.ts, "on a short window the member card, its Open with arrow and the Join menu stay inside the window" (decision 171) | passed |
| Join opens a real app: paradev, Terminal or iTerm | the lead's QA, below | passed |

`packages/cli/test/browser/run-page.test.ts` does not open a card; panels.test.ts is the browser story of the card, its Join menu, Copy command and the toast.

## Screenshots

From gate-05-check.ts, reviewer's card on r-7k2m:

- The card beside its node: [desktop light](gate-05/card-desktop-light.png), [desktop dark](gate-05/card-desktop-dark.png)
- The sheet on a phone: [phone light](gate-05/card-phone-light.png), [phone dark](gate-05/card-phone-dark.png)
- The Open with menu: [desktop light](gate-05/join-menu-desktop-light.png), [desktop dark](gate-05/join-menu-desktop-dark.png), [phone light](gate-05/join-menu-phone-light.png), [phone dark](gate-05/join-menu-phone-dark.png)
- The "Command copied" toast: [desktop light](gate-05/copied-desktop-light.png), [desktop dark](gate-05/copied-desktop-dark.png), [phone light](gate-05/copied-phone-light.png), [phone dark](gate-05/copied-phone-dark.png)

## Last lines of the run

On commit 9c8797f3:

```
== cli test/browser/panels.test.ts (card beside its node, sheet on a phone, Join menu, Copy command toast, Join logged, the card on a short window)
   ok
== cli test/browser/phone.test.ts (the card is a sheet from the bottom)
   ok
== cli test/join-page.test.ts (POST /runs/<id>/join, the logged line runs sous join, GET /api/join-apps)
   ok
== cli test/join-paradev.test.ts (Join in paradev passes the project and reads the workspace from --json)
   ok
== view test/card.test.tsx (the card, Join, the app menu, Copy command writes the command and toasts)
   ok
== view test/join.test.tsx (Copy command with no clipboard, menu focus)
   ok
== gate-05-check.ts (clipboard in Chromium, main Join in paradev, installed apps listed)
   ok
== gate 5: passed
```

From `gate-05/run.log`: panels.test.ts 6 of 6, phone.test.ts 27 of 27, join-page.test.ts 10 of 10,
join-paradev.test.ts 4 of 4, card.test.tsx 11 of 11, join.test.tsx 4 of 4, and the check:

```
phone dark: clipboard holds "sous join r-7k2m reviewer", toast "Command copied" shown
installed: paradev, terminal, iterm; listed: paradev (paradev), terminal (Terminal), iterm (iTerm)
✔ with no SOUS_JOIN_LOG, GET /api/join-apps lists the apps installed on this machine
ℹ pass 6
ℹ fail 0
```

## The lead's QA

The lead ran one live run of a one-member workflow, hello, whose agent greeter hands "HELLO?" to
the person, on Haiku at low effort, with `sous serve` on the run's own home. Each app was opened
once from the page's card for greeter and closed after.

- Terminal. Join opened a Terminal window that ran `sous join 20261206-003217-86c3 greeter`.
  Claude Code first asked whether to trust the run's new worktree, then showed greeter's session
  on Haiku 5.5 at low effort: [gate-05/join-terminal.png](gate-05/join-terminal.png). The card
  said "you are in this session". When the lead left the session, greeter went on, and the main
  button then read "Join in Terminal". Terminal was not running before, and the lead quit it.
- iTerm. Join opened an iTerm window on the same session, with greeter's turns in it:
  [gate-05/join-iterm.png](gate-05/join-iterm.png). The lead left the session and quit iTerm,
  which was not running before. The main button then read "Join in iTerm".
- paradev. With the stage 7 code, Join answered 409 and the toast said paradev's `worktrees open`
  is missing the required option `--project`. The fixed code (decision 170) opened a terminal in
  the paradev workspace and ran `sous join` there, which opened greeter's session. The lead
  closed that terminal with `paradev terminals close`. The steps and outputs are in
  [gate-05/join-paradev.txt](gate-05/join-paradev.txt). paradev opens a worktree only in a
  project it has, and the live run's folder is a temporary repository, so the lead ran the fixed
  `openIn` on the folder of a paradev workspace of the sous project, with the line the server
  builds for greeter. `sous join` runs the session in the member's own folder whatever the
  terminal's folder is. The page reaches `openIn` the same way for every app, as the Terminal and
  iTerm joins showed.

The screenshots are cropped to the session, without Claude Code's status line.
