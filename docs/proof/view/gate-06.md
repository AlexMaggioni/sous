# Gate 6

> The sidebar switches between Run and Build. Runs group by project or by status. Groups fold, and the browser remembers the choice.

Verdict: passed.

Rerun from the repository root, after `pnpm build`:

```
bash docs/proof/view/gate-06.sh
```

The script runs the tests below and gate-06-check.ts, and writes its log to `gate-06/run.log`.

## Cases

"Groups fold" means the project groups. In mock E only a project's head is a fold button (`app.js`, `data-fold`); the status groups and the Build group heads have no fold, so the page has none either.

| Case | Proved by | Result |
| --- | --- | --- |
| Build opens the Build mode at /workflows and Run comes back to Home | cli `test/browser/home-sidebar.test.ts`, "the sidebar switches between Run and Build..." (both themes, Chromium) | passed |
| Each mode goes back to the last page the person saw in it | the same test (Build back to /agents, Run back to /start); view `test/prefs.test.ts` | passed |
| Build goes back to its last page after a reload | `gate-06-check.ts` (Build back to /skills after a reload) | passed |
| The Build sidebar lists workflows, agents, skills and MCP servers | view `test/build-sidebar.test.tsx` | passed |
| Runs group by project | home-sidebar.test.ts (each project's runs show under its head); view `test/run-groups.test.ts`, "by project, E's runs group..." | passed |
| Runs group by status: Needs you, Running, Finished with counts | home-sidebar.test.ts (heads match /api/home's counts); run-groups.test.ts, "by status, the groups are Needs you, Running and Finished" | passed |
| A project folds: its waiting runs stay, its other runs hide, aria-expanded false | home-sidebar.test.ts; view `test/sidebar.test.tsx`; run-groups.test.ts, "a folded project still shows its waiting runs" | passed |
| A folded project opens again, and stays open after a reload | `gate-06-check.ts` (web folded, opened, reloaded: open) | passed |
| The grouping by status survives a reload | home-sidebar.test.ts; sidebar.test.tsx (remount) | passed |
| The fold survives a reload, and the project grouping with it | home-sidebar.test.ts; sidebar.test.tsx | passed |
| The choices show in a second tab of the same browser | `gate-06-check.ts` (second tab groups by status; after reload, the same folds) | passed |
| A browser whose storage throws still groups and folds for the visit | sidebar.test.tsx, "with a localStorage that throws..."; prefs.test.ts | passed |

The choices live in localStorage under `sous.groupBy`, `sous.folded`, `sous.lastRun` and `sous.lastBuild` (`packages/view/src/shell/prefs.ts`).

## Screenshots

- By project: [light](gate-06/by-project-light.png), [dark](gate-06/by-project-dark.png)
- By status: [light](gate-06/by-status-light.png), [dark](gate-06/by-status-dark.png)
- billing-api folded after a reload, with its waiting run still shown: [light](gate-06/folded-after-reload-light.png), [dark](gate-06/folded-after-reload-dark.png)
- Build back on Skills after a reload: [light](gate-06/build-light.png), [dark](gate-06/build-dark.png)

## Last lines of the run

```
== cli test/browser/home-sidebar.test.ts (switch, by status and by project, fold, reload)
   ok
== view test/sidebar.test.tsx (status and folds survive a remount, storage that throws)
   ok
== view test/build-sidebar.test.tsx (the Build sidebar's lists)
   ok
== view test/run-groups.test.ts (groups by project and by status, a folded project)
   ok
== view test/prefs.test.ts (last page of each mode, storage that throws)
   ok
== gate-06-check.ts (a second tab, an unfold through a reload, Build's last page after a reload)
   ok
== gate 6: passed
```

From `gate-06/run.log`: home-sidebar.test.ts 6 of 6 passed; vitest 2, 9, 5 and 4 tests passed; the check:

```
dark: second tab groups by status: Needs you 2 | Running 2 | Finished 4
dark: after reloads, billing-api folded and web open in both tabs
dark: Build went back to /skills after a reload
✔ the sidebar's choices hold in a second tab and through reloads in dark
ℹ pass 2
ℹ fail 0
```
