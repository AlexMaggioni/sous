import type { RunRow, Waits } from "@sous-run/sdk";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useApproveRun, useTellRun } from "../api/run-queries.ts";
import { clipWhen, whenAfter } from "../run/layout.ts";
import { lastPart, stepOfEntry } from "../run/model.ts";
import { ArtifactList } from "../run/parts.tsx";
import { folderName } from "../shell/run-groups.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { useToast } from "../ui/toast.tsx";

// E's needsCard: one Waits of a run, answered from Home with the requests of the run view's box.
// A question takes an answer, a tell to its entry, and sous's own reads "sous asks about <entry>:"
// (decision 107). An approval takes one button per exit and a
// note, an approve of its entry with that exit. A sent post clears the text, a refused one shows
// its err as a toast, and once it settles the runs read again, so the card goes once it is answered.

/**
 * The avatar of the entry that waits: the asking agent's, with the first letter of its agent, else
 * of its step, as the run view draws an entry's (decision 102), or the approval's mark. A question
 * of a step with no avatar, such as a script's, draws the helper's mark.
 */
function WaitAvatar({ wait }: { wait: Waits }) {
  if (wait.avatar) return <AvatarSvg spec={wait.avatar} letter={(wait.agent ?? lastPart(stepOfEntry(wait.entry))).charAt(0).toUpperCase()} size={22} />;
  return <AvatarSvg spec={{ kind: wait.kind === "approval" ? "approval" : "helper" }} size={22} />;
}

/** The card of `wait`, one of the waits of `run`. The title links to the run's page. */
export function NeedsCard({ run, wait }: { run: RunRow; wait: Waits }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();
  const telling = useTellRun(run.id);
  const approving = useApproveRun(run.id);
  const pending = telling.isPending || approving.isPending;
  const after = { onSuccess: () => setText(""), onError: (error: Error) => toast(error.message) };
  const approval = wait.kind === "approval";
  const note = text.trim();

  /** Sends the answer, or focuses the empty box. */
  const answer = () => {
    if (note) telling.mutate({ text: note, entry: wait.entry }, after);
    else box.current?.focus();
  };

  return (
    <article className="needs-card" aria-label={run.title}>
      <h3>
        <Link to="/runs/$id" params={{ id: run.id }}>
          {run.title}
        </Link>
        <span className="muted">{folderName(run.project)}</span>
      </h3>
      <div className="ihead">
        <WaitAvatar wait={wait} />
        {wait.from === "sous" ? (
          <span className="asks-h">
            sous asks about <span className="who mono">{wait.entry}</span>:
          </span>
        ) : (
          <>
            <span className="who mono">{wait.entry}</span>
            <span>{approval ? "waits for your approval" : "asks you"}</span>
          </>
        )}
        <span className="when">
          <RelativeTime at={wait.since} />
        </span>
      </div>
      <div className={approval ? "draft" : "q"}>{wait.text}</div>
      {approval ? <ArtifactList run={run} artifacts={wait.artifacts ?? []} /> : null}
      <textarea
        ref={box}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={approval ? "A note for the next step, if you want one." : `Your answer goes to ${wait.entry}`}
        aria-label={approval ? `Note for ${wait.entry}` : "Your answer"}
      />
      {approval ? (
        <div className="row">
          {(wait.exits ?? []).map((exit) => (
            <button
              key={exit.name}
              type="button"
              className="btn ink sm"
              data-exit={exit.name}
              title={`${exit.name} to ${exit.to}${exit.when ? whenAfter(exit.when) : ""}`}
              disabled={pending}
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
          <span className="or">Pick an exit.</span>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn ink" disabled={pending} onClick={answer}>
            Send answer
          </button>
          <span className="or">The run goes on as soon as you answer.</span>
        </div>
      )}
    </article>
  );
}
