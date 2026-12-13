import type { RunView, Waits } from "@sous-run/sdk";
import { type KeyboardEvent, useState } from "react";
import { useApproveRun, useTellRun } from "../api/run-queries.ts";
import { WaitingIcon } from "../ui/icons.tsx";
import { useToast } from "../ui/toast.tsx";
import { clipWhen, whenAfter } from "./layout.ts";
import { ArtifactList, EntryAvatar } from "./parts.tsx";

// The box under the run's thread. It answers the question that waits, or shows the approval that
// waits with one button per exit and a note. With several waiting, it says which entry it answers
// and lets the reader pick another. Otherwise it writes to an entry at work, as sous tell does.
// On a run at rest, stopped, blocked, failed or interrupted, it leaves a message for when the run
// resumes (decision 85). It sends the entry a step panel's Message aimed it at, and with no aim it
// sends no entry, and the engine keeps it for the run's current entry.

/** The statuses of a run at rest, whose box keeps a message for when the run resumes. */
const AT_REST: ReadonlySet<RunView["status"]> = new Set(["stopped", "blocked", "failed", "interrupted"]);

/** A step panel's Message: the entry the box writes to, and a count that changes with each click. */
export interface Aim {
  entry: string;
  n: number;
}

/** The chip of an entry, with its step's avatar. */
function EntryChip({ run, entry }: { run: RunView; entry: string }) {
  return (
    <span className="rchip">
      <EntryAvatar run={run} entry={entry} size={18} />
      <span className="mono">{entry}</span>
    </span>
  );
}

/** The row that picks which wait the box answers, when several wait. */
function WaitPicker({ run, waits, shown, onPick }: { run: RunView; waits: Waits[]; shown: Waits; onPick: (entry: string) => void }) {
  return (
    <div className="wait-pick" role="group" aria-label="Which entry to answer">
      <span className="lbl">{waits.length} wait for you:</span>
      {waits.map((wait) => (
        <button key={wait.entry} type="button" className="rchip pick" aria-pressed={wait.entry === shown.entry} onClick={() => onPick(wait.entry)}>
          <EntryAvatar run={run} entry={wait.entry} size={18} />
          <span className="mono">{wait.entry}</span>
        </button>
      ))}
    </div>
  );
}

/** The box of a run. `aim` is the step panel's last Message. */
export function RunBox({ run, aim }: { run: RunView; aim: Aim | null }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [seenAim, setSeenAim] = useState(aim?.n ?? 0);
  const [writeTo, setWriteTo] = useState<string | null>(null);
  const toast = useToast();
  const telling = useTellRun(run.id);
  const approving = useApproveRun(run.id);
  const busy = telling.isPending || approving.isPending;

  // A Message on a step panel aims the box at that entry: its wait when it waits, else a message.
  if (aim && aim.n !== seenAim) {
    setSeenAim(aim.n);
    if (run.waits.some((wait) => wait.entry === aim.entry)) {
      setPicked(aim.entry);
      setWriteTo(null);
    } else setWriteTo(aim.entry);
  }

  const after = { onSuccess: () => setText(""), onError: (error: Error) => toast(error.message) };
  const wait = writeTo ? undefined : (run.waits.find((each) => each.entry === picked) ?? run.waits[0]);
  const target = writeTo ?? run.at[0];
  const atRest = !wait && AT_REST.has(run.status);

  if (!wait && !run.can.tell) {
    return <div className="composer-done">{run.status === "done" ? "The run is done, so the box is closed." : "No entry can take a message now."}</div>;
  }

  const send = () => {
    const said = text.trim();
    if (!said || busy) return;
    if (wait?.kind === "question") telling.mutate({ text: said, entry: wait.entry }, after);
    else if (!wait) {
      const entry = atRest ? writeTo : target;
      telling.mutate(entry ? { text: said, entry } : { text: said }, after);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      send();
    }
  };
  const textarea = (placeholder: string, label: string) => (
    <div className="cbox">
      <textarea rows={wait ? 3 : 2} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={label} />
    </div>
  );
  const picker = run.waits.length > 1 && wait ? <WaitPicker run={run} waits={run.waits} shown={wait} onPick={(entry) => setPicked(entry)} /> : null;
  const backToWait =
    !wait && run.waits.length ? (
      <button type="button" className="link r" onClick={() => setWriteTo(null)}>
        Back to what waits
      </button>
    ) : null;

  if (wait?.kind === "approval") {
    const note = text.trim();
    return (
      <div className="composer answer" id="composer">
        {picker}
        <div className="to-row">
          <WaitingIcon />
          <EntryChip run={run} entry={wait.entry} />
          <span className="lbl">waits for your approval</span>
        </div>
        <ArtifactList run={run} artifacts={wait.artifacts ?? []} />
        {textarea("A note for the next step, if you want one.", `Note for ${wait.entry}`)}
        <div className="c-foot exits-foot">
          <span className="hint">Pick an exit.</span>
          {(wait.exits ?? []).map((exit) => (
            <button
              key={exit.name}
              type="button"
              className="btn ink sm"
              data-exit={exit.name}
              title={`${exit.name} to ${exit.to}${exit.when ? whenAfter(exit.when) : ""}`}
              disabled={busy}
              onClick={() => approving.mutate({ entry: wait.entry, exit: exit.name, ...(note ? { note } : {}) }, after)}
            >
              {exit.name}
              {exit.when ? (
                <>
                  {" "}
                  <span className="xw">{clipWhen(exit.when)}</span>
                </>
              ) : null}
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (wait) {
    return (
      <div className="composer answer" id="composer">
        {picker}
        <div className="to-row">
          <WaitingIcon />
          <span className="lbl">Answer</span>
          <EntryChip run={run} entry={wait.entry} />
        </div>
        {textarea(`Your answer to ${wait.entry}`, "Your answer")}
        <div className="c-foot">
          <span className="hint">The run goes on as soon as you answer.</span>
          <button type="button" className="btn ink sm" disabled={busy} onClick={send}>
            Send answer
          </button>
        </div>
      </div>
    );
  }

  const sendButton = (
    <button type="button" className="btn ink sm" disabled={busy} onClick={send}>
      Send
    </button>
  );
  if (atRest) {
    return (
      <div className="composer" id="composer">
        {writeTo ? (
          <div className="to-row">
            <span className="lbl">To</span>
            <EntryChip run={run} entry={writeTo} />
            {backToWait}
          </div>
        ) : null}
        {textarea("Leave a message for when the run resumes.", "Message")}
        <div className="c-foot">
          <span className="hint">sous keeps it and sends it to the step's agent when the run resumes.</span>
          {sendButton}
        </div>
      </div>
    );
  }

  return (
    <div className="composer" id="composer">
      <div className="to-row">
        <span className="lbl">To</span>
        {target ? <EntryChip run={run} entry={target} /> : <span className="lbl">the entry at work</span>}
        {backToWait}
      </div>
      {textarea("Steer the agent at work.", "Message")}
      <div className="c-foot">
        <span className="hint">It reaches the agent at its next tool call.</span>
        {sendButton}
      </div>
    </div>
  );
}
