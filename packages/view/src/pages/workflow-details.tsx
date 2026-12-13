import type { InputView, WorkflowView } from "@sous-run/sdk";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useId, useState, type FormEvent } from "react";
import { projectsQuery, runsQuery, useShortPath, useStartRun } from "../api/queries.ts";
import { formatAgo } from "../format.ts";
import { CopyButton } from "../ui/copy.tsx";
import { FailedIcon, StateIcon } from "../ui/icons.tsx";
import { TOASTS, useToast } from "../ui/toast.tsx";
import { StartSelect } from "./start-select.tsx";

// E's details pane of a workflow (app.js:741-749), headed "Workflow": Start with the inputs, sous
// check, the last runs and the source file. Above 760 wide it sits beside the stage, and at 760 or
// less it is the page's Details tab.

/**
 * E's Start of a workflow. Each input has its name, "required" when it is, its default as the value,
 * and its description as the placeholder. Each field stacks its label above its input, as E's do,
 * with no hint line. A project's workflow, at `place` its dir, starts in its project. A user's
 * workflow, at place "~", starts in the project the select picks, the first of GET /projects at
 * first. The select leaves out a project whose folder is gone, and with every project gone the
 * section says so in place of saying no project has a run (decision 112). Start posts a WorkflowStart with the workflow's file, so a project's workflow of the same
 * name does not take its place, and with each input that is not blank. It checks no required input
 * first: the server refuses a start that lacks one, and its error shows as a toast (G8). Start is
 * disabled while the post is out, and the answer's run opens.
 */
function StartSection({ workflow, place }: { workflow: WorkflowView; place: string }) {
  const listed = useQuery(projectsQuery()).data ?? [];
  const projects = listed.filter((project) => !project.gone);
  const navigate = useNavigate();
  const toast = useToast();
  const ids = useId();
  const start = useStartRun();
  const [values, setValues] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);

  const own = place !== "~";
  const chosen = picked !== null && projects.some((project) => project.dir === picked) ? picked : projects[0]?.dir;
  const dir = own ? place : chosen;
  const valueOf = (input: InputView) => values[input.name] ?? input.default ?? "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dir === undefined || start.isPending) return;
    const inputs: Record<string, string> = {};
    for (const input of workflow.inputs) {
      const value = valueOf(input).trim();
      if (value) inputs[input.name] = value;
    }
    start.mutate(
      { project: dir, workflow: workflow.file, inputs },
      {
        onSuccess: (answer) => void navigate({ to: "/runs/$id", params: { id: answer.id } }),
        onError: (error) => toast(error.message),
      },
    );
  };

  return (
    <form className="sec first" id="wf-start" onSubmit={submit}>
      <h2>Start</h2>
      {workflow.inputs.map((input) => (
        <div key={input.name} className="field stack">
          <label htmlFor={`${ids}-${input.name}`}>
            {input.name} {input.required ? <span className="req">required</span> : null}
          </label>
          <input
            id={`${ids}-${input.name}`}
            value={valueOf(input)}
            placeholder={input.description}
            onChange={(event) => setValues({ ...values, [input.name]: event.target.value })}
          />
        </div>
      ))}
      {own ? null : (
        <div className="field stack">
          <StartSelect
            label="Project"
            value={chosen ?? null}
            choices={projects.map((project) => ({ value: project.dir, label: project.name }))}
            onChange={(value) => value && setPicked(value)}
          />
        </div>
      )}
      <div className="form-foot">
        <button type="submit" className="btn ink sm" disabled={start.isPending || dir === undefined}>
          Start
        </button>
        <span className="muted">in {own ? folderOf(place) : "the project you pick"}</span>
      </div>
      {!own && !projects.length ? (
        <p className="muted">
          {listed.length ? "The folder of every project is gone." : "No project has a run yet."}{" "}
          <Link to="/start" search={{ size: "workflow", workflow: workflow.name }} style={{ textDecoration: "underline" }}>
            Start it in a folder
          </Link>
        </p>
      ) : null}
    </form>
  );
}

/** A project's name, the last part of its dir, as GET /projects names it. */
const folderOf = (dir: string) => dir.replace(/\/+$/, "").split("/").pop() || dir;

/** E's sous check section: each problem, then each warning. A workflow with neither has none. */
function Check({ workflow }: { workflow: WorkflowView }) {
  const lines = [...workflow.problems, ...workflow.warnings];
  if (lines.length === 0) return null;
  return (
    <div className="sec">
      <h2>sous check</h2>
      {lines.map((line, at) => (
        <div key={at} className="check-line">
          <FailedIcon />
          <span>{line}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * E's last runs of the workflow, from GET /runs: the runs of its name, and for a project's
 * workflow only those in its project. Each shows its state, its title and E's ago of its end, else
 * of its start, and links to its page.
 */
function LastRuns({ workflow, place }: { workflow: WorkflowView; place: string }) {
  const all = useQuery(runsQuery()).data ?? [];
  const runs = all.filter((run) => run.workflow === workflow.name && (place === "~" || run.project === place));
  const now = Date.now();
  return (
    <div className="sec">
      <h2>
        Last runs <span className="n">{runs.length}</span>
      </h2>
      <div className="rows">
        {runs.length === 0 ? <p className="muted">No runs yet.</p> : null}
        {runs.map((run) => (
          <Link key={run.id} className="row" to="/runs/$id" params={{ id: run.id }}>
            <StateIcon state={run.status} />
            <span className="t">{run.title}</span>
            <span className="r">{formatAgo(Date.parse(run.endedAt ?? run.createdAt), now)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * The workflow's source file: where it is, with a button that copies the path for an editor, then
 * E's text of the file, each line numbered from 1. A long line scrolls the pre sideways, so the pre
 * takes the focus, and the arrow keys scroll it (gate 12, axe's scrollable-region-focusable).
 */
function Source({ file, source }: { file: string; source: string }) {
  const short = useShortPath();
  const lines = source.replace(/\n$/, "").split("\n");
  return (
    <div className="sec">
      <h2>Source file</h2>
      <div className="check-line">
        <code className="mono">{short(file)}</code>
        <CopyButton text={file} label="Copy the path" done={TOASTS.path} />
      </div>
      <div className="box">
        <pre className="code" tabIndex={0}>
          {lines.map((line, at) => (
            <Fragment key={at}>
              {at > 0 ? "\n" : null}
              <span className="ln">{at + 1}</span>
              {line}
            </Fragment>
          ))}
        </pre>
      </div>
    </div>
  );
}

/** E's details pane of a workflow, in its pane slot. `place` is its project's dir, or "~" for the user's. */
export function WorkflowDetails({ workflow, place }: { workflow: WorkflowView; place: string }) {
  return (
    <div className="pane-slot">
      <aside className="pane details" aria-label="Workflow details">
        <div className="pane-head">
          <h2>Workflow</h2>
        </div>
        <div className="details-body">
          <StartSection workflow={workflow} place={place} />
          <Check workflow={workflow} />
          <LastRuns workflow={workflow} place={place} />
          <Source file={workflow.file} source={workflow.source} />
        </div>
      </aside>
    </div>
  );
}
