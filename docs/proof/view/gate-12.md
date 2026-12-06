# Gate 12: access

## The gate's words

axe finds no serious or critical issue on any screen; every action works from the keyboard, and
focus is always visible.

## Verdict

Passed.

## Cases

Each case runs `sous serve` on the fixture home of mock E's data (`test/helpers/fixture-home.ts`),
in Chromium, on a temporary HOME. `axe(page)` in `test/helpers/browser.ts` fails on any serious or
critical issue.

### axe

| Case | Proved by | Result |
| --- | --- | --- |
| No serious or critical issue on each of the 17 screens of `test/helpers/screens.ts`, at 1440x900 and 375x812, light and dark (68 runs). The screens: home, run r-7k2m, r-7k2m with the reviewer's card, r-3f9a, r-2b7e, r-8c1d, r-9d4c, r-1c5f, Start, the workflow implement-ticket, the agent implementer, agents, skills, the skill writing-tests, MCP servers, the MCP server linear, workflows | `a11y.test.ts` "axe passes on every screen" | passed |
| No serious or critical issue with each panel open, light and dark: the sidebar drawer and the card sheet at 375; the card, the Join menu and the "Command copied" toast, the @ list, the Discard dialog and a disabled hint at 1440 | `a11y.test.ts` "axe passes with each panel open" | passed |

### Every action from the keyboard

`a11y-keys.test.ts` "every action works from the keyboard" drives these with keys only, and checks
the outcome in the page or the store:

- the sidebar link to a run;
- a member node opens its card, and Escape closes it;
- an edge with Enter filters the thread, a labelled and an unlabelled route, then Show all;
- the pane folds and unfolds;
- the @ list picks a member, and Send sends;
- approve with a note, and send back;
- Join's arrow opens the menu, and Copy command shows the toast;
- Start begins a run of each size, with its selects worked by keys;
- the phone tabs move with the arrow keys;
- the phone menu button opens the sidebar, and its link opens a run;
- a catalog list opens its item, on workflows, agents, skills and MCP servers;
- a Build sidebar row opens its page;
- a workflow page's member node opens its card, and Escape goes back;
- a workflow page's Start begins a run;
- Escape closes the menu, then the card and its filter, then the route's filter, at 1440;
- Escape on a phone closes the menu, then the sheet, then the drawer;
- Stop, then Discard with its dialog.

All 18 pass. The actions of gates 2 to 7 that it leaves out are in `gate-12-check.ts` "the actions
a11y-keys.test.ts leaves out work from the keyboard":

| Gate | Action by keys | Result |
| --- | --- | --- |
| 3 | Focus on a thread row lights its arrow (`button.elabel.hl` for implementer to reviewer); Enter on its avatar filters by member and goes to /runs/r-7k2m/implementer; Show all clears it | passed |
| 5 | The card's Message at 1440 sets the receiver in the box | passed |
| 5 | Join's main button, and an app in the Join menu, each write their `SOUS_JOIN_LOG` line | passed |
| 4 | The @ button "Add a member", everyone picked, a chip removed by keys and put back, and a send to everyone that reaches each member but setup and overseer, read from the store | passed |
| 6 | The Run and Build switch with the arrow keys and Enter, status and project with Space and Enter, and a project group folded and unfolded with Enter and Space | passed |
| 7 | The Edit hint shows on focus, the Used by link opens the workflow, the workflow's Edit hint and the New agent hint show on focus | passed |
| 11 | On a phone, the strip opens Thread, the sheet's See its messages opens Thread, and the workflow's Details tab opens with the arrow keys | passed |
| 2 | On home, Approve with a note from r-2b7e's needs card | passed |
| 2, 4 | The folded strip's Answer, then Write to someone else, Back to your answer, and the answer in the store | passed |

### Focus is always visible

| Case | Proved by | Result |
| --- | --- | --- |
| Each Tab stop on each of the 17 screens, at both sizes, shows a focus look | `a11y.test.ts` "focus is always visible" (light theme only, and any box-shadow counts) | passed |
| Each Tab stop on each of the 17 screens, at both sizes and in both themes (68 walks), looks different when focused than after focus leaves it (an outline that draws, a box-shadow, a background or a border color), and sits in the viewport | `gate-12-check.ts` "focus shows on every stop of every screen, in both themes" | passed |
| Focus shows inside each open panel, in both themes: the card at 1440, the sheet and the drawer at 375, the Join menu items moved with ArrowDown, the Discard dialog, and the @ list, whose marked option looks different from the others | `gate-12-check.ts` "focus shows inside each open panel, in both themes" | passed |

The focus check can fail. A copy of it that hid the focus outline and box-shadow failed, for example
"home at desktop: 32 stops, 28 without a visible focus". That copy was deleted after the run.

## Screenshots

In [gate-12/](gate-12/):

- [the card, light](gate-12/card-light.png) and [dark](gate-12/card-dark.png)
- [the Join menu, light](gate-12/join-menu-light.png), [dark](gate-12/join-menu-dark.png), and [an item marked by ArrowDown](gate-12/join-menu-item-highlighted.png)
- [the Discard dialog, light](gate-12/discard-dialog-light.png) and [dark](gate-12/discard-dialog-dark.png)
- [the @ list opened by keys](gate-12/mention-list-from-keys.png), and its marked option [light](gate-12/mention-on-light.png) and [dark](gate-12/mention-on-dark.png)
- [a focused row lights its arrow](gate-12/row-focus-lights-arrow.png)
- [the Edit hint on focus](gate-12/edit-hint-on-focus.png)
- [the strip focused](gate-12/strip-focused.png)

## Rerun

```
bash docs/proof/view/gate-12.sh
```

It runs `a11y.test.ts` and `a11y-keys.test.ts` in packages/cli, then
`docs/proof/view/gate-12-check.ts`, each through `test/with-temp-home.mjs`. Each starts its own
`sous serve` on port 0 and stops it. The script exits 1 when any of them fails. The whole output of
the last run is in [gate-12/run.log](gate-12/run.log).

## Last lines of the run

```
a11y.test.ts:         tests 117, pass 117, fail 0
a11y-keys.test.ts:    tests 18, pass 18, fail 0
gate-12-check.ts:
  ✔ home: approve from a needs card (236.672541ms)
  ✔ gates 2 and 4: the folded strip's Answer, the box's switches, and the answer (1016.009709ms)
✔ the actions a11y-keys.test.ts leaves out work from the keyboard (3593.829042ms)
ℹ tests 90
ℹ pass 90
ℹ fail 0
ℹ duration_ms 22012.65
gate 12: passed
exit 0
```
