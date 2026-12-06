# Gate 14: the old page is gone, and the docs describe the new one

Verdict: passed.

> 14. The old page and the transcript page are gone. The README, the sous skill and the changelog
> describe the new page.

Rerun it from the repository root, after `pnpm build`:

```sh
bash docs/proof/view/gate-14.sh
```

It exits non-zero when any check fails, and writes its output to `docs/proof/view/gate-14/run.log`.

## Cases

| Case | What proves it | Result |
| --- | --- | --- |
| `packages/cli/src/page.ts`, `src/graph.ts` and the `packages/cli/page/` folder do not exist | gate-14.sh tests each path, and that git tracks no `page.ts`, `graph.ts` or file in `packages/cli/page/`. It also checks that the old tests `page.test.ts`, `page-place.test.ts`, `test/live/page.ts` and the built `dist/page.js` and `dist/graph.js` are gone | passed |
| No file under `packages/` names them | `git grep` over `packages/` for an import of `./page.js` or `./graph.js`, for `page.ts` or `graph.ts`, for `page/page.js` or `page/page.css`, and for a transcript page. None matches. The view's own `src/graph/` and `src/pages/` folders are the new page and do not match. Each pattern was seen to match a name that exists, such as `serve.ts`, so the grep can fail | passed |
| The old addresses answer the new page | `serve-page.test.ts`, "the old page's addresses answer the new page": `/page.js`, `/page.css` and `/runs/r-old1/members/builder`, the transcript address, each answer 200 with the built `index.html` | passed, 11 of 11 in the file |
| `--new-page` exits 2 | `serve-page.test.ts`, "sous serve --new-page exits 2 as an unknown flag": exit code 2, stderr `Unknown flag --new-page.`, empty stdout | passed |
| The package ships no page folder | `pack.test.ts`, "the cli package publishes no page folder": `files` holds no `page`, and the cli folder has no `page/` | passed, 5 of 5 in the file |
| The same on the built command, by hand | gate-14.sh starts `node packages/cli/dist/cli.js serve --port 0` on a temp HOME and SOUS_HOME, gets `/page.js`, `/page.css` and `/runs/r1/members/builder` (each 200, `text/html`, the same bytes as `/`), stops it by its pid, then runs `serve --new-page` (exit 2) | passed |
| The README describes the new page | the lines below, each grepped by gate-14.sh | passed |
| The sous skill describes the new page | `packages/cli/skill/sous/SKILL.md`, the only sous skill in the repository, lines 36 to 38 below | passed |
| The changelog describes the new page | the 0.2.0 section's "The page", lines 60 to 78 below | passed |
| The old page's words are gone | gate-14.sh finds none of "each member's transcript", "a member's transcript", "transcript page", "shows the runs in three groups", "as an SVG graph", "`page/` holds", `src/page.ts` or `src/graph.ts` in README.md, the skill or `packages/cli/README.md`, and not the old serve line ("a page of the runs with each run's thread, ... each member's transcript, and a box") in the changelog's 0.2.0 section | passed |

## The lines that describe the new page

README.md, line 30 and lines 121 to 144:

```
sous serve                              # a page to watch and answer the runs
```

> `sous serve [--port N] [--no-open]` opens a page of the runs, at http://127.0.0.1:4318. Its
> sidebar has two modes. Run has Home, which lists what needs you first, Start a run, and the runs,
> grouped by project or by status. Build shows the workflows, agents, skills and MCP servers of
> your projects and your home folder. Creating and editing them come later.
>
> - A run's page is its team as a graph, with the thread beside it. The thread folds to a thin
>   rail, and a strip on the graph then shows what needs you, or else the last message. Click a
>   route or a member to see only its messages. The page reads the run again each second.
> - The box under the thread answers a question, approves, or sends the work back with a note.
>   Else it writes to the members you name with @: one, several or `@everyone`.
> - A member's card has Message and Join. Join opens `sous join` in paradev, Terminal, iTerm or
>   Ghostty, whichever this machine has, and Copy command copies the command. The run's head has
>   Stop, Resume and Discard.
> - Start begins the three sizes of run: one session from a prompt, a team from agent names, or a
>   workflow with its inputs.
> - Each agent has an avatar, a shape in a muted color, on the graph, in the thread and in the
>   sidebar. ...
>
> The page works at 1440 pixels wide and on a phone, in light and dark.

README.md line 189, the packages table: "`packages/view` | the page `sous serve` sends, in React."

`packages/cli/skill/sous/SKILL.md`, lines 36 to 38:

> `sous serve` opens a page in the browser where the user sees each run, answers, approves, sends
> the work back, stops, resumes and joins a member. When a run waits for the user, give them that
> command to type too.

CHANGELOG.md, 0.2.0, "### The page", lines 62 to 78:

> - `sous serve` opens a page of the runs in the browser. Its sidebar has two modes. Run has Home,
>   which lists what needs you first, Start a run, and the runs, grouped by status or by project,
>   the repository each run works in. Build shows the workflows, agents, skills and MCP servers of
>   your projects and your home folder.
> - A run's page is its team as a graph, with the thread beside it, which folds to a thin rail.
>   The page reads the run again each second, so a new message, a status change or what a member
>   does now shows with no reload.
> - The box answers a question, approves, sends the work back with a note, or writes to one
>   member, several or `@everyone`, named with @.
> - A member's card has Message and Join. Join opens `sous join <run> <member>` in paradev,
>   Terminal, iTerm or Ghostty, whichever the machine has. Copy command copies that command.
> - Start begins a run of each size, in the folder `sous serve` started in or in the project of an
>   earlier run, and opens its page.
> - An agent's page shows its avatar, model, effort, tools, MCP servers, the workflows that use
>   it, and the `skills:` line of its file. ...
> - There is no page for a member's transcript. The page works at 1440 pixels wide and on a phone,
>   in light and dark.

## The run's last lines

From `docs/proof/view/gate-14/run.log`, commit 59878ea8:

```
## The built command, by hand: old addresses answer index.html, --new-page exits 2
     GET /page.js -> 200 text/html; charset=utf-8
     GET /page.css -> 200 text/html; charset=utf-8
     GET /runs/r1/members/builder -> 200 text/html; charset=utf-8
     sous serve --new-page -> exit 2: sous: Unknown flag --new-page. See sous help.
ok   dist/cli.js serve
...
ok   README.md: no member's transcript page, no three groups, no SVG graph
ok   packages/cli/skill/sous/SKILL.md: no member's transcript page, no three groups, no SVG graph
ok   packages/cli/README.md: no member's transcript page, no three groups, no SVG graph
ok   changelog 0.2.0: the old serve line is gone
gate 14: every check passed
```

43 checks, none failed.
