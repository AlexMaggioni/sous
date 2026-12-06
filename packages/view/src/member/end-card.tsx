import type { Run } from "../api/contract.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { CardHead } from "./head.tsx";

// E's popEnd: the card of the done node, and of the person's node, "you".

/** The end node a card opens on: done, or the person. */
export type End = "done" | "person";

/**
 * The card of an end node. done has the run's result, or how a handoff to done ends the run. you
 * names each member that waits for the person, with its button, or says how a member reaches you.
 * `onAnswer` closes the card and puts the person in the box under the thread.
 */
export function EndCard({ end, run, titleId, onClose, onAnswer }: { end: End; run: Run; titleId: string; onClose: () => void; onAnswer: () => void }) {
  if (end === "done") {
    return (
      <>
        <CardHead avatar={<AvatarSvg spec={{ kind: "done" }} size={24} />} name="done" titleId={titleId} onClose={onClose} />
        <div className="pop-sec">{run.result || "A handoff to done ends the run. Its message is the result."}</div>
      </>
    );
  }
  return (
    <>
      <CardHead avatar={<AvatarSvg spec={{ kind: "you" }} size={24} />} name="you" titleId={titleId} onClose={onClose} />
      {run.needs.length === 0 ? <div className="pop-sec">A member that hands to you waits for your answer in the thread.</div> : null}
      {run.needs.map((need) => {
        const approval = need.kind === "approval";
        return (
          <div key={`${need.member}-${need.seq}`}>
            <div className="pop-sec">
              {need.member} {approval ? "waits for your approval" : "asks you a question"}. The box under the thread takes your {approval ? "decision" : "answer"}.
            </div>
            <div className="pop-actions">
              <button type="button" className="btn ink" onClick={onAnswer}>
                {approval ? "Approve or send back" : "Answer"}
              </button>
            </div>
          </div>
        );
      })}
    </>
  );
}
