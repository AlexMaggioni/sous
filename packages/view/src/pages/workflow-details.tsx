import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useId, useState, type FormEvent } from "react";
import type { InputSpec, RunRow, ScheduleRow, WorkflowSchedule, WorkflowView } from "../api/contract.ts";
import { homeQuery, useScheduleAct, useStartRun } from "../api/queries.ts";
import { formatAgo, formatMinute } from "../format.ts";
import { CopyButton } from "../ui/copy.tsx";
import { FailedIcon, RunIcon } from "../ui/icons.tsx";
import { TOASTS, useToast } from "../ui/toast.tsx";
import { StartSelect } from "./start-select.tsx";

// E's details pane of a workflow (app.js:741-749), headed "Workflow": Start with the inputs, the
// schedule when the file has one, the brief, sous check, the last runs and the source file. Above
// 760 wide it sits beside the stage, and at 760 or less it is the page's Details tab.

/**
 * E's Start of a workflow. Each input has its name, "required" when it is, its default as the value,
 * and its description as the placeholder. Each field stacks its label above its input, as E's do,
 * with no hint line. A project's workflow starts in its project.
 * A user's workflow starts in the project the select picks, the folder sous serve started in at
 * first. Start posts a workflow StartRequest with each input that is not blank, and checks no
 * required input first: sous serve refuses a start that lacks one, and its err shows as a toast
 * (G8). Start is disabled while the post is out, and the answer's run opens.
 */
function StartSection({ workflow }: { workflow: WorkflowView }) {
  const home = useQuery(homeQuery()).data;
  const navigate = useNavigate();
  const toast = useToast();
  const ids = useId();
  const start = useStartRun();
  const [values, setValues] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string | null>(null);

  const projects = home?.projects ?? [];
  const chosen = picked !== null && projects.some((project) => project.dir === picked) ? picked : home?.here.dir;
  const dir = workflow.project?.dir ?? chosen;
  const valueOf = (input: InputSpec) => values[input.name] ?? input.default ?? "";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dir === undefined || start.isPending) return;
    const inputs: Record<string, string> = {};
    for (const input of workflow.inputs) {
      const value = valueOf(input).trim();
      if (value) inputs[input.name] = value;
    }
    start.mutate(
      { project: dir, size: "workflow", workflow: workflow.name, inputs },
      {
        onSuccess: (answer) => {
          if (answer.run) void navigate({ to: "/runs/$id", params: { id: answer.run } });
          else toast(answer.out.trim() || "sous serve started no run.");
        },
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
      {workflow.project || !home ? null : (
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
        <span className="muted">in {workflow.project?.name ?? "the project you pick"}</span>
      </div>
    </form>
  );
}

/** The name sous schedule on takes for `file`: its base name without .md, as the command's. */
const scheduleName = (file: string) => (file.split("/").pop() ?? file).replace(/\.md$/, "");

/** A row's state as its line says it: on with its next time, off, or held. */
function stateOf(row: ScheduleRow): string {
  if (row.state === "on" && row.next) return `on, next at ${formatMinute(row.next)}`;
  return row.state;
}

/**
 * One row of a workflow's schedule: its project, its state and its buttons. An off row has Turn on,
 * an on row Turn off, and a held row its reason, then Turn on again and Turn off. A button posts
 * {project, workflow, on} to /schedules, and both stay disabled while the post is out. A refusal's
 * err shows as a toast, the way a refused start's does. The toast hangs on the post's promise and
 * not on mutate's onError, since the refetch after a refusal can drop this row, as when the file
 * lost its on: block, and mutate's callbacks never run once the row is gone.
 */
function ScheduleLine({ row, workflow }: { row: ScheduleRow; workflow: string }) {
  const act = useScheduleAct();
  const toast = useToast();
  const post = (on: boolean) => act.mutateAsync({ project: row.project.dir, workflow, on }).catch((error: Error) => toast(error.message));
  const turnOn = (label: string) => (
    <button type="button" className="btn sm" disabled={act.isPending} onClick={() => post(true)}>
      {label}
    </button>
  );
  const turnOff = (
    <button type="button" className="btn sm" disabled={act.isPending} onClick={() => post(false)}>
      Turn off
    </button>
  );
  return (
    <div className="row plain sched">
      <span className="t">{row.project.name}</span>
      <span className="r">{stateOf(row)}</span>
      {row.state === "held" && row.held ? <span className="why">{row.held}</span> : null}
      <span className="acts">
        {row.state === "off" ? turnOn("Turn on") : null}
        {row.state === "held" ? turnOn("Turn on again") : null}
        {row.state === "off" ? null : turnOff}
      </span>
    </div>
  );
}

/**
 * Not in E: the schedule of a workflow whose file has an on: block that passes the check (decision
 * 67). It shows said beside the cron line, or the line alone when said has no words for it
 * (decision 64), the block's inputs, hands-off and overseer, and a line per row. A project's
 * workflow with no row yet shows an off line for its project. A home folder's workflow, the one
 * whose schedule carries the command, shows the command to type in a project in place of a Turn on
 * of its own (decision 8), also when it is read as a project's (decision 72), and its rows keep
 * their buttons. A schedule-state.json that cannot be read shows its problem (decision 62), and
 * then no off line, since the project's state is not known.
 */
function ScheduleSection({ workflow, schedule }: { workflow: WorkflowView; schedule: WorkflowSchedule }) {
  const name = scheduleName(workflow.file);
  const own = workflow.project;
  const offLine = own && !schedule.problem && !schedule.command && !schedule.rows.some((row) => row.project.dir === own.dir);
  const rows = offLine ? [...schedule.rows, { project: own, workflow: name, state: "off" as const }] : schedule.rows;
  const inputs = Object.entries(schedule.inputs);
  return (
    <div className="sec">
      <h2>Schedule</h2>
      <dl className="kv">
        <dt>Runs</dt>
        <dd>
          {schedule.said ? <span>{schedule.said} </span> : null}
          <span className="mono">{schedule.cron}</span>
        </dd>
        {inputs.length ? (
          <>
            <dt>Inputs</dt>
            <dd>
              {inputs.map(([input, value]) => (
                <div key={input}>
                  <span className="mono">{input}</span> {value}
                </div>
              ))}
            </dd>
          </>
        ) : null}
        <dt>Hands-off</dt>
        <dd>{schedule.handsOff ? "yes" : "no"}</dd>
        {schedule.overseer ? (
          <>
            <dt>Overseer</dt>
            <dd>{schedule.overseer}</dd>
          </>
        ) : null}
      </dl>
      {schedule.problem ? (
        <div className="check-line sched-note">
          <FailedIcon />
          <span>{schedule.problem}</span>
        </div>
      ) : null}
      {schedule.command ? (
        <div className="sched-note">
          <p className="muted">Type this in a project to turn it on there.</p>
          <div className="check-line">
            <code className="mono">{schedule.command}</code>
            <CopyButton text={schedule.command} label="Copy the command" done={TOASTS.command} />
          </div>
        </div>
      ) : null}
      {rows.length ? (
        <div className="rows sched-rows">
          {rows.map((row) => (
            <ScheduleLine key={row.project.dir} row={row} workflow={name} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** A heading as Markdown reads one: "#" to "######", then a space or the line's end. */
const HEADING = /^#{1,6}(?:\s|$)/;

/** A line that Markdown keeps on its own line: a list item, "-", "*", "+" or "1." and a space, or a heading. */
const OWN_LINE = /^(?:[-*+]|\d+\.)\s|^#{1,6}(?:\s|$)/;

/**
 * `brief`'s paragraphs as Markdown reads them. A blank line, or several, with spaces or none, ends a
 * paragraph, and the paragraphs come back with one blank line between them. Inside a paragraph each
 * line loses its spaces at both ends, and one newline reads as a space. A list item or a heading
 * starts its own line, and a heading ends its line. The text keeps each {{name}} as it is. Fenced
 * code is not read: its lines join as any paragraph's do.
 */
function briefText(brief: string): string {
  const paragraphs = brief.replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*(?:\n[ \t]*)+/);
  return paragraphs
    .map((paragraph) => {
      const lines = paragraph.split("\n").map((line) => line.trim());
      let text = "";
      let heading = false;
      for (const line of lines) {
        if (line === "") continue;
        if (text === "") text = line;
        else text += heading || OWN_LINE.test(line) ? `\n${line}` : ` ${line}`;
        heading = HEADING.test(line);
      }
      return text;
    })
    .filter((text) => text !== "")
    .join("\n\n");
}

/** E's brief, its paragraphs joined as briefText says, with each {{name}} marked as a placeholder. */
function Brief({ brief }: { brief: string }) {
  // split with a capture keeps each {{name}} at an odd index.
  const parts = briefText(brief).split(/(\{\{\w+\}\})/);
  return (
    <div className="sec">
      <h2>Brief</h2>
      <div className="box pre">
        {parts.map((part, at) =>
          at % 2 === 1 ? (
            <span key={at} className="ph">
              {part}
            </span>
          ) : (
            <Fragment key={at}>{part}</Fragment>
          ),
        )}
      </div>
    </div>
  );
}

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

/** E's last runs of the file: each run's icon, title and E's ago of its end, else of its start, linking to its page. */
function LastRuns({ workflow }: { workflow: WorkflowView }) {
  const now = Date.now();
  return (
    <div className="sec">
      <h2>
        Last runs <span className="n">{workflow.runs.length}</span>
      </h2>
      <div className="rows">
        {workflow.runs.length === 0 ? <p className="muted">No runs yet.</p> : null}
        {workflow.runs.map((run) => (
          <Link key={run.id} className="row" to="/runs/$id" params={{ id: run.id }}>
            <RunIcon status={run.status} />
            <span className="t">{run.title}</span>
            <span className="r">{formatAgo(Date.parse(run.endedAt ?? run.createdAt), now)}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/**
 * E's source file, each line numbered from 1. A long line scrolls the pre sideways, so the pre
 * takes the focus, and the arrow keys scroll it (gate 12, axe's scrollable-region-focusable).
 */
function Source({ source }: { source: string }) {
  const lines = source.replace(/\n$/, "").split("\n");
  return (
    <div className="sec">
      <h2>Source file</h2>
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

/** E's details pane of a workflow, in its pane slot. */
export function WorkflowDetails({ workflow }: { workflow: WorkflowView }) {
  return (
    <div className="pane-slot">
      <aside className="pane details" aria-label="Workflow details">
        <div className="pane-head">
          <h2>Workflow</h2>
        </div>
        <div className="details-body">
          <StartSection workflow={workflow} />
          {workflow.schedule ? <ScheduleSection workflow={workflow} schedule={workflow.schedule} /> : null}
          <Brief brief={workflow.brief} />
          <Check workflow={workflow} />
          <LastRuns workflow={workflow} />
          {workflow.source ? <Source source={workflow.source} /> : null}
        </div>
      </aside>
    </div>
  );
}
