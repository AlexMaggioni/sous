import { Tabs } from "@base-ui/react/tabs";
import { useQuery } from "@tanstack/react-query";
import { type MouseEvent, type ReactNode, useCallback, useMemo, useState } from "react";
import type { WorkflowView } from "@sous-run/sdk";
import { useShortPath, workflowQuery } from "../api/queries.ts";
import { WorkflowCard } from "../member/workflow-card.tsx";
import { type GraphRun, RunGraph } from "../run/graph.tsx";
import type { ThreadFilter } from "../run/model.ts";
import { folderName } from "../shell/run-groups.ts";
import { DISABLED_BTN, Hint } from "../ui/hint.tsx";
import { CheckIcon, FailedIcon } from "../ui/icons.tsx";
import { PHONE, useMedia } from "../ui/use-media.ts";
import { isMissing, NoSuch, ReadFailed } from "./not-found.tsx";
import { WorkflowDetails } from "./workflow-details.tsx";

// E's pageWorkflow (app.js:733-750): one workflow, read as the project's with ?project=<dir>, or
// the user's with ?project=~. The head has the name, a disabled Edit with its hint, the
// description and the meta. The canvas draws the steps and exits with the run's graph, as a run
// that has not started, and a click on a step opens its card beside it. The selection is the
// page's own state, as in E, and changes no URL. The details pane sits beside the stage. At 760
// wide or less, E's Steps and Details tabs show one of them: the tab sets the runview's tab-team
// or tab-thread class, the names style.css hides by.

/** The phone tab the workflow view shows: Steps is tab-team, and Details is E's tab-thread. */
type WorkflowTab = "team" | "thread";

/**
 * The meta's sous check line: failed when the workflow has problems, which leave it no steps, the
 * count of its warnings, else passed (G9).
 */
function checkOf(workflow: WorkflowView): { ok: boolean; text: string } {
  if (workflow.problems.length > 0) return { ok: false, text: "sous check failed" };
  const n = workflow.warnings.length;
  if (n > 0) return { ok: false, text: `sous check has ${n} ${n === 1 ? "warning" : "warnings"}` };
  return { ok: true, text: "sous check passed" };
}

/** E's tabs of a workflow, Steps and Details. */
function WorkflowTabs({ tab, onTab }: { tab: WorkflowTab; onTab: (tab: WorkflowTab) => void }) {
  return (
    <Tabs.Root value={tab} onValueChange={(value: WorkflowTab) => onTab(value)}>
      <Tabs.List className="tabs">
        <Tabs.Tab value="team" className={(state) => (state.active ? "on" : "")}>
          Steps
        </Tabs.Tab>
        <Tabs.Tab value="thread" className={(state) => (state.active ? "on" : "")}>
          Details
        </Tabs.Tab>
      </Tabs.List>
    </Tabs.Root>
  );
}

/** E's run-top of a workflow: the head, the description, the meta, and at 760 wide or less the tabs. */
function WorkflowHead({ workflow, place, tabs }: { workflow: WorkflowView; place: string; tabs?: ReactNode }) {
  const check = checkOf(workflow);
  const short = useShortPath();
  return (
    <div className="run-top">
      <div className="head">
        <h1>{workflow.name}</h1>
        <div className="actions">
          <Hint text="Editing from the page comes later">
            <button type="button" className="btn sm" aria-disabled="true" style={DISABLED_BTN} onClick={(event) => event.preventDefault()}>
              Edit
            </button>
          </Hint>
        </div>
      </div>
      {workflow.description ? <p className="sub">{workflow.description}</p> : null}
      <div className="meta">
        {/* A long path breaks anywhere, so it scrolls nothing sideways on a phone. */}
        <span className="mono" style={{ color: "var(--text)", overflowWrap: "anywhere" }}>
          {short(workflow.file)}
        </span>
        <span className="opt">
          Project <b>{place === "~" ? "any" : folderName(place)}</b>
        </span>
        <span>
          {check.ok ? <CheckIcon /> : <FailedIcon />}
          <b>{check.text}</b>
        </span>
      </div>
      {tabs}
    </div>
  );
}

/**
 * What a click inside the canvas leaves alone: a node, the open card, or a button other than an
 * exit's label. An exit selects nothing on a workflow, so a click on one clears the card, as E's
 * click falls through to #canvas when the page is not a run.
 */
const ON_GRAPH = ".react-flow__node, .pop, button:not(.elabel)";

/** The workflow's steps as the graph reads a run: one that has not started, with nothing at work. */
const idleRun = (workflow: WorkflowView): GraphRun => ({
  id: "",
  frame: { path: "", kind: "root", workflow: workflow.name, ended: false, steps: workflow.steps },
  status: "running",
  at: [],
  waits: [],
  events: [],
});

/** The workflow's head and its canvas, with the card of the selected step. */
function WorkflowScreen({ workflow, place }: { workflow: WorkflowView; place: string }) {
  // Only a step is selected: an exit has no card on a workflow.
  const [selection, setSelection] = useState<ThreadFilter>(null);
  const [tab, setTab] = useState<WorkflowTab>("team");
  const phone = useMedia(PHONE);
  const select = useCallback((next: ThreadFilter) => setSelection(next && "step" in next ? next : null), []);
  const run = useMemo(() => idleRun(workflow), [workflow]);
  const step = selection && "step" in selection ? workflow.steps.find((each) => each.id === selection.step) : undefined;
  const graphed = workflow.steps.length > 0;
  /** E's click on the empty canvas closes the card. */
  const onCanvas = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest(ON_GRAPH)) return;
    setSelection(null);
  };
  return (
    <div className={phone ? `runview tab-${tab}` : "runview"} id="runview">
      <section className="stage">
        <WorkflowHead workflow={workflow} place={place} tabs={phone ? <WorkflowTabs tab={tab} onTab={setTab} /> : undefined} />
        <div className="canvas-wrap" id="canvas-wrap">
          <div className="canvas" id="canvas" onClick={onCanvas}>
            {graphed ? <RunGraph run={run} selection={selection} lit={null} onSelect={select} /> : null}
          </div>
          {graphed ? <div className="canvas-hint">Click a step to see it.</div> : null}
        </div>
      </section>
      <WorkflowDetails workflow={workflow} place={place} />
      {step ? <WorkflowCard step={step} place={place} onClose={() => setSelection(null)} /> : null}
    </div>
  );
}

/** The page at /workflows/$name[?project=<dir or ~>]. */
export function WorkflowPage({ name, project }: { name: string; project?: string }) {
  const read = useQuery(workflowQuery(name, project));
  if (read.error) return isMissing(read.error) ? <NoSuch what="workflow" /> : <ReadFailed error={read.error} />;
  if (!read.data) return null;
  return <WorkflowScreen workflow={read.data} place={project ?? "~"} />;
}
