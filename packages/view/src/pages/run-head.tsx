import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Tabs } from "@base-ui/react/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { forgetRun, useRunAct, useShortPath, type RunAct } from "../api/queries.ts";
import type { Run, RunStatus } from "../api/contract.ts";
import { formatMinute } from "../format.ts";
import { CopyButton } from "../ui/copy.tsx";
import { MemberIcon, RunIcon, StoppedIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { RelativeTime } from "../ui/relative-time.tsx";
import { TOASTS, useToast } from "../ui/toast.tsx";
import type { RunTab } from "./run.tsx";

// E's runHead: the title and the run's acts (Q7), the meta line, and the phone's Team and Thread
// tabs.

const STATUS_WORD: Record<RunStatus, string> = {
  running: "Running",
  waiting: "Needs you",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  interrupted: "Interrupted",
};

/** The run's status word. A helper's question that is no approval went to the member that started it, so the helper waits for that member, not for you. */
const statusWord = (run: Run) => (run.status === "waiting" && !run.needsYou && run.parent ? `Waits for ${run.parent.member}` : STATUS_WORD[run.status]);

/** A run act's mutation, which shows a refused POST's err as a toast. */
function useAct(id: string, act: RunAct, onDone?: () => void) {
  const toast = useToast();
  const mutation = useRunAct(id, act);
  return {
    pending: mutation.isPending,
    run: () => mutation.mutate(undefined, { onSuccess: onDone, onError: (error) => toast(error.message) }),
  };
}

/** Discard, which asks first in an AlertDialog, since sous discard deletes the run's files (decision 19). */
function Discard({ run }: { run: Run }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  // The run is gone once its discard lands, so the page goes home, then drops the run's read.
  const discard = useAct(run.id, "discard", () => void navigate({ to: "/" }).then(() => forgetRun(queries, run.id)));
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open={open} onOpenChange={setOpen}>
      <AlertDialog.Trigger ref={trigger} className="btn sm" disabled={discard.pending}>
        Discard
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="sheet-scrim" />
        <AlertDialog.Popup
          className="pop small dialog"
          initialFocus={focusQuiet(() => cancel.current)}
          finalFocus={focusQuiet(() => trigger.current)}
        >
          <AlertDialog.Title render={<h3 />}>Discard this run?</AlertDialog.Title>
          <AlertDialog.Description className="muted" style={{ marginTop: 6 }}>
            sous deletes the run, its worktrees and its branches.
          </AlertDialog.Description>
          <div className="pop-actions">
            <AlertDialog.Close ref={cancel} className="btn sm">
              Cancel
            </AlertDialog.Close>
            <button
              type="button"
              className="btn ink sm"
              onClick={() => {
                setOpen(false);
                discard.run();
              }}
            >
              Discard
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

/**
 * What the run is: its workflow, one session, or its team. The workflow links with the run's
 * project dir, which sous serve answers with that project's workflow, else the user's, the order a
 * start resolves in. A workflow made for this run is in neither folder, so its name is no link. Its
 * label is one inner span, so the meta's flex box puts no gap before the comma.
 */
function What({ run }: { run: Run }) {
  if (run.workflow?.made) {
    return (
      <span className="opt">
        <span>
          Workflow <b>{run.workflow.name}</b>, made for this run
        </span>
      </span>
    );
  }
  if (run.workflow) {
    return (
      <span className="opt">
        Workflow{" "}
        <Link to="/workflows/$name" params={{ name: run.workflow.name }} search={{ project: run.project.dir }}>
          <b>{run.workflow.name}</b>
        </Link>
      </span>
    );
  }
  if (run.size === "session") {
    return (
      <span className="opt">
        <b>One session</b>
      </span>
    );
  }
  return (
    <span className="opt">
      Team <b>{run.members.map((member) => member.name).join(", ")}</b>
    </span>
  );
}

/**
 * Not in E: the mark of a run a schedule started, "Started by the schedule of triager at 15:00".
 * The name links to the workflow's page in the schedule's project (decision 63), and the minute
 * reads as format.ts formatMinute gives it.
 */
function ScheduleMark({ schedule }: { schedule: NonNullable<Run["schedule"]> }) {
  return (
    <span>
      Started by the schedule of{" "}
      <Link to="/workflows/$name" params={{ name: schedule.workflow }} search={{ project: schedule.project }}>
        <b>{schedule.workflow}</b>
      </Link>{" "}
      at <b>{formatMinute(schedule.minute)}</b>
    </span>
  );
}

/**
 * The mark of a helper's run: "Started by lead in run <id>: <why>", the starter's run a link to its
 * page. The line is one inner span, so the meta's flex box has one item and the line wraps as text.
 */
function ParentMark({ parent }: { parent: NonNullable<Run["parent"]> }) {
  return (
    <span>
      <span>
        Started by <b>{parent.member}</b> in run{" "}
        <Link to="/runs/$id" params={{ id: parent.run }} className="mono">
          <b>{parent.run}</b>
        </Link>
        {parent.why === undefined ? null : `: ${parent.why}`}
      </span>
    </span>
  );
}

/** The run head of a run. Stop shows while the run can stop, else Resume and Discard as it allows them. */
export function RunHead({ run, tab, onTab }: { run: Run; tab: RunTab; onTab: (tab: RunTab) => void }) {
  const stop = useAct(run.id, "stop");
  const resume = useAct(run.id, "resume");
  const short = useShortPath();
  return (
    <div className="run-top">
      <div className="head">
        <h1>{run.title}</h1>
        <div className="actions">
          {run.can.stop ? (
            <button type="button" className="btn sm" disabled={stop.pending} onClick={stop.run}>
              <StoppedIcon />
              Stop
            </button>
          ) : null}
          {!run.can.stop && run.can.resume ? (
            <button type="button" className="btn ink sm" disabled={resume.pending} onClick={resume.run}>
              Resume
            </button>
          ) : null}
          {!run.can.stop && run.can.discard ? <Discard run={run} /> : null}
        </div>
      </div>
      <div className="meta">
        <span>
          <RunIcon status={run.status} />
          <b>{statusWord(run)}</b>
        </span>
        {run.holder?.state === "joined" ? (
          <span>
            <MemberIcon state="joined" />
            <b>Waits for you to leave the session</b>
          </span>
        ) : null}
        <span className="mono opt">{run.id}</span>
        {run.branch ? (
          <span>
            Branch{" "}
            <b className="mono" style={{ overflowWrap: "anywhere" }}>
              {run.branch}
            </b>
            <CopyButton text={run.branch} label="Copy the branch name" done={TOASTS.branch} />
          </span>
        ) : (
          <span>
            {/* A long folder breaks anywhere, and its label stays whole, so it scrolls nothing sideways on a phone. */}
            <span style={{ whiteSpace: "nowrap" }}>Works in </span>
            <b className="mono" style={{ overflowWrap: "anywhere" }}>
              {short(run.folder)}
            </b>
          </span>
        )}
        <What run={run} />
        <span className="opt">
          Project <b>{run.project.name}</b>
        </span>
        <span className="opt">
          Started{" "}
          <b>
            <RelativeTime at={run.createdAt} />
          </b>
        </span>
        {run.parent ? <ParentMark parent={run.parent} /> : null}
        {run.schedule ? <ScheduleMark schedule={run.schedule} /> : null}
      </div>
      <Tabs.Root value={tab} onValueChange={(value: RunTab) => onTab(value)}>
        <Tabs.List className="tabs">
          <Tabs.Tab value="team" className={(state) => (state.active ? "on" : "")}>
            {run.size === "session" ? "Session" : "Team"}
          </Tabs.Tab>
          <Tabs.Tab value="thread" className={(state) => (state.active ? "on" : "")}>
            Thread <span className="n">{run.thread.length}</span>
            {run.needs.length > 0 ? <span className="tdot" /> : null}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.Root>
    </div>
  );
}
