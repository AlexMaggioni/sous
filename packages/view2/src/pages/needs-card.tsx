import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { Need, RunRow } from "../api/contract.ts";
import { useApprove, useTell } from "../api/queries.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { RelativeTime } from "../ui/relative-time.tsx";
import { useToast } from "../ui/toast.tsx";

// E's needsCard: one open question or approval of a run, answered from Home with the same requests
// as the run page's box (DESIGN.md B9). An answer is a tell to the asker. Approve takes the note
// when there is one, and Send back is a tell to the asker that needs a note. A sent post clears the
// text, a refused one shows its err as a toast, and once it settles the run and home queries read
// again, so the card goes once the need is answered.

/**
 * The card of `need`, the oldest open need of `run`. The title links to the run's page. `count` is
 * how many needs the run has open, and more than one shows "1 of <count>".
 */
export function NeedsCard({ run, need, count }: { run: RunRow; need: Need; count: number }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();
  const telling = useTell(run.id);
  const approving = useApprove(run.id);
  const pending = telling.isPending || approving.isPending;
  const after = { onSuccess: () => setText(""), onError: (error: Error) => toast(error.message) };
  const avatar = run.avatars.find((each) => each.member === need.member)?.avatar;
  const approval = need.kind === "approval";

  /** The trimmed text, or none after it focuses the empty box. */
  const written = () => {
    const value = text.trim();
    if (!value) box.current?.focus();
    return value;
  };
  const tell = () => {
    const value = written();
    if (value) telling.mutate({ text: value, member: need.member }, after);
  };
  const approve = () => {
    const note = text.trim();
    approving.mutate(note ? { member: need.member, note } : { member: need.member }, after);
  };

  return (
    <article className="needs-card" aria-label={run.title}>
      <h3>
        <Link to="/runs/$id" params={{ id: run.id }}>
          {run.title}
        </Link>
        <span className="muted">{run.project.name}</span>
      </h3>
      <div className="ihead">
        <AvatarSvg spec={avatar ?? { kind: "helper" }} letter={need.member.charAt(0).toUpperCase()} size={22} />
        <span className="who">{need.member}</span>
        <span>{approval ? "asks for your approval" : "asks you"}</span>
        {count > 1 ? <span className="muted">1 of {count}</span> : null}
        <span className="when">
          <RelativeTime at={need.at} />
        </span>
      </div>
      <div className={approval ? "draft" : "q"}>{need.text}</div>
      <textarea
        ref={box}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={approval ? "What should change? Needed to send it back." : `Your answer goes to ${need.member}`}
        aria-label={approval ? `Note for ${need.member}` : "Your answer"}
      />
      {approval ? (
        <div className="row">
          <button type="button" className="btn ink" disabled={pending} onClick={approve}>
            Approve
          </button>
          <button type="button" className="btn" disabled={pending} onClick={tell}>
            Send back
          </button>
          {need.next ? (
            <span className="or">
              Approve runs <span className="mono">{need.next}</span> next.
            </span>
          ) : null}
        </div>
      ) : (
        <div className="row">
          <button type="button" className="btn ink" disabled={pending} onClick={tell}>
            Send answer
          </button>
          <span className="or">The run goes on as soon as you answer.</span>
        </div>
      )}
    </article>
  );
}
