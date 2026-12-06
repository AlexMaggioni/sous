# Gate 7: the Build pages

## The gate's words

> The Build pages show a workflow with its graph and details, an agent with its avatar, model,
> effort, tools, skills, MCP servers, file, instructions and the workflows that use it, a skill,
> and an MCP server. Create and edit show as disabled hints.

## Verdict

Passed.

## How to rerun

From the repository root, after `pnpm build`:

```
bash docs/proof/view/gate-07.sh
```

The script runs each test below through the package's temp-HOME wrapper, then
`docs/proof/view/gate-07-check.ts`, which starts its own `sous serve` on port 0 on E's fixture
home and opens it in Chromium at 1440x900. It writes its output to `gate-07/run.log` and exits
non-zero when a check fails.

## Cases

The browser story is `packages/cli/test/browser/build-pages.test.ts`, test "the Build pages show a
workflow, an agent, the agents list, skills and MCP servers, with their hints", in light and dark,
with axe on each screen. Its steps are named by function below.

| Case | Proved by | Result |
| --- | --- | --- |
| The workflow page shows its graph: each member's node with its sub line, and done | build-pages `workflowScreen`; view `workflow-page.test.tsx` "the nodes carry E's sub lines..." | passed |
| The workflow page shows its details: Start "in billing-api" with its inputs, the last runs, the numbered source | build-pages `workflowScreen`; view `workflow-details.test.tsx` (Start posts a StartRequest, last runs, source numbered from 1, sous check lists) | passed |
| A member's card on the workflow links to its agent page | build-pages `workflowScreen` (click and Enter on reviewer, Agent link opens /agents/reviewer) | passed |
| The agent page shows its avatar | build-pages `agentScreen` (Avatar row "hex, lavender", the line, the head svg); view `agent.test.tsx` "reviewer's avatar block" | passed |
| ... its model and effort | build-pages `agentScreen` (Model "opus", Effort "high"); view `agent.test.tsx` "reviewer shows its rows..." | passed |
| ... its tools | build-pages `agentScreen` (Tools "Read, Grep, Glob, Bash(git diff:*)"); view `agent.test.tsx` (allow, deny, all, and each `mcp__<server>` of the MCP servers row left out, decision 168) | passed |
| ... its skills | build-pages `agentScreen` (Skills "reviewing", linking to /skills/reviewing); view `agent.test.tsx` (Codex's skills text) | passed |
| ... its MCP servers, when it has one | `gate-07-check.ts` "writer lists its MCP server slack as a link"; view `agent.test.tsx` "writer's MCP chip links to /mcp/slack". build-pages shows reviewer's "none" | passed |
| ... its file | build-pages `agentScreen` (File `~/.claude/agents/reviewer.md`); `gate-07-check.ts` (writer's and codex-fixer's files) | passed |
| ... its instructions | build-pages `agentScreen` (the box equals the file's body) | passed |
| ... the workflows that use it | build-pages `agentScreen` ("Used by 1", implement-ticket linked); `gate-07-check.ts` (writer used by release-notes, codex-fixer "Used by 0"); cli `catalog.test.ts` "usedBy: an agent lists the workflows..." | passed |
| A Codex agent shows the same page | `gate-07-check.ts` "codex-fixer runs on Codex"; view `agent.test.tsx` "codex-fixer runs on Codex..." | passed |
| A skill page | build-pages `skillScreens` (reviewing: File, Used by reviewer; security-review: no agent lists it); view `skill-mcp.test.tsx` | passed |
| An MCP server page | build-pages `mcpScreens` (slack: kind, address, scope, secret masked, Used by writer; linear); view `skill-mcp.test.tsx`; cli `catalog-mcp.test.ts` | passed |
| Create shows as a disabled hint: New agent in the sidebar and on the agents list | build-pages `agentScreen` (Tab to sidebar New agent, aria-disabled, hint, focus ring) and `agentsScreen` (hover hint); `gate-07-check.ts` (a click goes nowhere); view `catalog-list.test.tsx`, `disabled-look.test.tsx` | passed |
| Edit shows as a disabled hint on the agent page | build-pages `agentScreen` (Tab to Edit, aria-disabled, hint); `gate-07-check.ts` (a click goes nowhere); view `agent.test.tsx`, `disabled-look.test.tsx` | passed |
| Edit shows as a disabled hint on the workflow page | `gate-07-check.ts` "the workflow page's Edit is a disabled hint" (aria-disabled, a click goes nowhere, Tab shows "Editing from the page comes later"); view `workflow-page.test.tsx`, `disabled-look.test.tsx` | passed |
| The avatar swatches are a disabled hint | build-pages `agentScreen` (Tab to "Avatar shapes and colors", hint "Picking it here comes with editing") | passed |
| The data behind the pages comes from the files | cli `catalog.test.ts`, `catalog-mcp.test.ts`, `catalog-setup.test.ts`, `fixture-catalog.test.ts` (the routes sous serve answers) | passed |

## Output of the last run

On commit 9c8797f3:

```
== cli: build pages browser story and catalog tests: passed      (47 tests, 0 failed)
== view: workflow, details, agent, skill and MCP, catalog list, disabled look: passed      (6 files, 64 tests)
✔ writer lists its MCP server slack as a link, and its skill
✔ codex-fixer runs on Codex, and no workflow uses it
✔ the workflow page's Edit is a disabled hint, by mouse and by keyboard
✔ the agent page's Edit and the agents list's New agent go nowhere on a click
ℹ pass 4
ℹ fail 0
== gate-07-check: writer's MCP servers, a Codex agent, the disabled hints, screenshots: passed
gate 7: passed
```

The check printed "writer Tools: Read, Grep, Bash(git log:*)". The whole output is in
`gate-07/run.log`.

## Screenshots

- [Workflow implement-ticket](gate-07/workflow-implement-ticket.png)
- [The workflow's Edit hint](gate-07/workflow-edit-hint.png)
- [Agent reviewer](gate-07/agent-reviewer.png)
- [Agent writer, with its MCP server](gate-07/agent-writer.png)
- [Agent codex-fixer](gate-07/agent-codex-fixer.png)
- [The agents list's New agent hint](gate-07/agents-new-agent-hint.png)
- [Skill reviewing](gate-07/skill-reviewing.png)
- [MCP server slack](gate-07/mcp-slack.png)

## The Tools row and mcp__slack

The first run of this check showed writer's Tools row as "Read, Grep, Bash(git log:*), mcp__slack",
where its file and E say "Read, Grep, Bash(git log:*)". `agents.ts` adds `mcp__<server>` to an allow
list so the agent's servers still run, and the page showed that resolved list. Decision 168 now
leaves out each `mcp__<server>` the MCP servers row names, and the check asserts the row is exactly
the file's list.
