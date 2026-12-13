import type { RunView, ShownStatus } from "@sous-run/sdk";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Tabs } from "@base-ui/react/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useShortPath } from "../api/queries.ts";
import { forgetRun, type RunAct, useRunAct } from "../api/run-queries.ts";
import { CopyButton } from "../ui/copy.tsx";
import { FileIcon, StateIcon, StoppedIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { RelativeTime } from "../ui/relative-time.tsx";
import { TOASTS, useNotesToast, useToast } from "../ui/toast.tsx";

// The run's head: its title and its acts, Stop, Resume and Discard as the run's `can` allows them,
// the meta line with its status, `blocked` with its reason, its tags, attached files and named
// results, and a link to its artifacts, and the phone's Steps and Thread tabs. A result whose value
// is one web address is a link.

/** A value that is one web address, which the head shows as a link. */
const WEB_ADDRESS = /^https?:\/\/\S+$/;

/** The phone tab the run view shows: the graph of steps, or the thread. */
export type RunTab = "team" | "thread";

const STATUS_WORD: Record<ShownStatus, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Needs you",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  interrupted: "Interrupted",
};

/** A run act's mutation, which shows a refused call's error as a toast. `onDone` gets the notes of the reply. */
function useAct(id: string, act: RunAct, onDone?: (notes: readonly string[]) => void) {
  const toast = useToast();
  const mutation = useRunAct(id, act);
  return {
    pending: mutation.isPending,
    run: () => mutation.mutate(undefined, { onSuccess: onDone, onError: (error) => toast(error.message) }),
  };
}

/**
 * Discard, which asks first in an AlertDialog, since it deletes the run's files. The notes of its
 * reply, such as a teardown that failed, show in a toast that stays until Dismiss (decision 104).
 */
function Discard({ run }: { run: RunView }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const showNotes = useNotesToast();
  // The run is gone once its discard lands, so the page goes home, then drops the run's read.
  const discard = useAct(run.id, "discard", (notes) => {
    showNotes(`Run ${run.id} is gone.`, notes);
    void navigate({ to: "/" }).then(() => forgetRun(queries, run.id));
  });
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
        <AlertDialog.Popup className="pop small dialog" initialFocus={focusQuiet(() => cancel.current)} finalFocus={focusQuiet(() => trigger.current)}>
          <AlertDialog.Title render={<h3 />}>Discard this run?</AlertDialog.Title>
          <AlertDialog.Description className="muted dialog-d">sous deletes the run, its worktrees and its branches.</AlertDialog.Description>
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

/** The head of a run. */
export function RunHead({ run, tab, onTab }: { run: RunView; tab: RunTab; onTab: (tab: RunTab) => void }) {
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
          {run.can.resume ? (
            <button type="button" className="btn ink sm" disabled={resume.pending} onClick={resume.run}>
              Resume
            </button>
          ) : null}
          {run.can.discard ? <Discard run={run} /> : null}
        </div>
      </div>
      <div className="meta">
        <span className="run-status" data-status={run.status}>
          <StateIcon state={run.status} />
          <b>{STATUS_WORD[run.status]}</b>
          {run.reason && run.status !== "done" ? <span className="reason">{run.reason}</span> : null}
        </span>
        <span className="mono opt">{run.id}</span>
        {run.branch ? (
          <span>
            Branch <b className="mono wrap-any">{run.branch}</b>
            <CopyButton text={run.branch} label="Copy the branch name" done={TOASTS.branch} />
          </span>
        ) : (
          <span>
            <span className="nowrap">Works in </span>
            <b className="mono wrap-any">{short(run.folder)}</b>
          </span>
        )}
        {run.workflow ? (
          <span className="opt">
            Workflow <b>{run.workflow}</b>
          </span>
        ) : null}
        <span className="opt">
          Project <b className="wrap-any">{short(run.project)}</b>
        </span>
        <span className="opt">
          Started{" "}
          <b>
            <RelativeTime at={run.createdAt} />
          </b>
        </span>
        {run.tags && Object.keys(run.tags).length ? (
          <span className="opt">
            Tags{" "}
            {Object.entries(run.tags).map(([key, value], i) => (
              <span key={key}>
                {i ? ", " : null}
                <b className="wrap-any">{`${key}: ${value}`}</b>
              </span>
            ))}
          </span>
        ) : null}
        {run.attached?.length ? (
          <span className="opt">
            Attached{" "}
            {run.attached.map((file, i) => (
              <span key={file.name}>
                {i ? ", " : null}
                <b className="mono wrap-any" title={file.about}>
                  {file.name}
                </b>
              </span>
            ))}
          </span>
        ) : null}
        {run.results?.length ? (
          <span>
            Results{" "}
            {run.results.map((result, i) => (
              <span key={result.name}>
                {i ? ", " : null}
                {result.name}:{" "}
                {result.value === undefined ? (
                  "not yet"
                ) : WEB_ADDRESS.test(result.value) ? (
                  <a href={result.value} target="_blank" rel="noreferrer">
                    <b className="wrap-any">{result.value}</b>
                  </a>
                ) : (
                  <b className="wrap-any">{result.value}</b>
                )}
              </span>
            ))}
          </span>
        ) : null}
        <span>
          <Link to="/runs/$id/artifacts" params={{ id: run.id }} className="artifacts-l">
            <FileIcon />
            Artifacts <span className="n">{run.artifacts.length}</span>
          </Link>
        </span>
      </div>
      <Tabs.Root value={tab} onValueChange={(value: RunTab) => onTab(value)}>
        <Tabs.List className="tabs">
          <Tabs.Tab value="team" className={(state) => (state.active ? "on" : "")}>
            Steps
          </Tabs.Tab>
          <Tabs.Tab value="thread" className={(state) => (state.active ? "on" : "")}>
            Thread <span className="n">{run.events.length}</span>
            {run.waits.length > 0 ? <span className="tdot" /> : null}
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.Root>
    </div>
  );
}
