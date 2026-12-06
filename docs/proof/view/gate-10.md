# Gate 10: Start

## The gate's words

Start begins each of the three sizes of run, and the new run's page opens.

## Verdict

Passed.

## Cases

`sous serve` runs in the fixture home's billing-api project, and the fake programs of the test
world run the new runs' turns.

| Case | Proved by | Result |
| --- | --- | --- |
| Start begins one session with an agent | `home-sidebar.test.ts` "Start begins a session, a team and a workflow...", light and dark: the store has the run with size `session`, its team, prompt and project; a fake turn of it ran. `gate-10-check.ts` "Start begins a session run and opens its page" | passed |
| Start begins a team of two agents with a brief | the same story: size `team`, the team in order with the brief; a turn ran. `gate-10-check.ts` "Start begins a team run..." | passed |
| Start begins the implement-ticket workflow with its inputs | the same story: size `workflow`, the workflow's name and inputs; a turn ran. `gate-10-check.ts` "Start begins a workflow run..." | passed |
| The new run's page opens, for each size | the same story's `startRun`: the address becomes `/runs/<new id>`, the page's heading is the run's title, and the sidebar lists the run. `gate-10-check.ts` checks the same, and that the run is not failed or interrupted after its first turn | passed |
| The server starts each size and refuses a bad start | `start-page.test.ts`: a session with and without an agent, a team chain with its brief, a workflow with its inputs, another project's folder, and 400, 415 and 403 refusals that start nothing | passed, 9 tests |
| The form posts each size, and a 2xx opens the run's page | `packages/view/test/start.test.tsx`: "One session posts...", "A team of agents posts...", "...Start posts the workflow with its inputs", "a 2xx opens the page of the run the answer names", "a 4xx shows its message as a toast and stays on Start" | passed, 15 tests |

The three runs the check started, with their status after the first turn, are in
[gate-10/starts.json](gate-10/starts.json): a session, a team and a workflow, each `running`.

## Rerun

```
bash docs/proof/view/gate-10.sh
```

It runs `home-sidebar.test.ts` and `start-page.test.ts` in packages/cli, `start.test.tsx` in
packages/view, and `docs/proof/view/gate-10-check.ts`, each through `test/with-temp-home.mjs`. It
exits 1 when a check fails.

## Last lines of the run

```
== view: test/start.test.tsx
 Test Files  1 passed (1)
      Tests  15 passed (15)
== gate-10-check.ts: the three starts once more, with screenshots
▶ gate 10: Start begins a session, a team and a workflow, and opens each new run's page
  ✔ Start begins a session run and opens its page (0.79625ms)
  ✔ Start begins a team run and opens its page (0.056125ms)
  ✔ Start begins a workflow run and opens its page (0.044292ms)
  ✔ the three runs are three new runs (0.041834ms)
✔ gate 10: Start begins a session, a team and a workflow, and opens each new run's page (2927.689542ms)
ℹ tests 5
ℹ pass 5
ℹ fail 0
gate 10: passed
```

The full output is in [gate-10/run.log](gate-10/run.log). The cli part ran 15 tests, all passed.

## Evidence

Each size's filled Start form, and the new run's page it opened, at 1440x900 in light:

- One session: [gate-10/session-start.png](gate-10/session-start.png),
  [gate-10/session-run-page.png](gate-10/session-run-page.png)
- A team: [gate-10/team-start.png](gate-10/team-start.png),
  [gate-10/team-run-page.png](gate-10/team-run-page.png)
- A workflow: [gate-10/workflow-start.png](gate-10/workflow-start.png),
  [gate-10/workflow-run-page.png](gate-10/workflow-run-page.png)

The check takes each run-page shot as soon as the run's first turn starts in the fake programs. The
page reads the run once a second, so a shot can show the run before that read. The team run's shot
shows every member "not started" and an empty thread. A team's first turn is setup's, and setup's
prompt is not a message to the person, so the thread stays empty while setup works. The lead
started a team run on the fixture server and read it through the API: setup showed "working" by
the third second, with the thread still empty. Gate 9 proves the page shows a change within two
seconds.
