import type { HelperRow, RunStatus } from "../api/contract.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { CardHead } from "./head.tsx";
import { JoinActions } from "./join.tsx";

// E's popHelper: the card of a helper run that a member started, with decision 35's text while it
// works.

/** What the helper does now. */
function nowOf(helper: HelperRow): string {
  const texts: Record<RunStatus, string> = {
    running: "Working on its task.",
    waiting: "Working on its task.",
    done: `Done. It sent its result to ${helper.member}.`,
    failed: `Failed before it sent a result to ${helper.member}.`,
    stopped: "Stopped before it sent a result.",
    interrupted: "Interrupted before it sent a result.",
  };
  return texts[helper.status];
}

/**
 * The card of `helper`: who started it, its Now, its last text or result, its session, and Join
 * while the parent run goes on (`ended` false).
 */
export function HelperCard({
  helper,
  ended,
  titleId,
  boundary,
  onClose,
}: {
  helper: HelperRow;
  ended: boolean;
  titleId: string;
  boundary?: Element | null;
  onClose: () => void;
}) {
  const last = helper.last || helper.result;
  return (
    <>
      <CardHead avatar={<AvatarSvg spec={{ kind: "helper" }} size={28} />} name={helper.name} titleId={titleId} status={`helper of ${helper.member}`} onClose={onClose} />
      <div className="pop-sec">
        <div className="lbl">Now</div>
        <div className="now">{nowOf(helper)}</div>
      </div>
      <div className="pop-sec">
        <div className="lbl">Last text</div>
        <div className="quote">{last || <span className="muted">Nothing yet.</span>}</div>
      </div>
      <dl className="kv">
        <dt>Session</dt>
        <dd className="mono">{helper.id}</dd>
      </dl>
      {ended ? null : (
        <div className="pop-actions">
          <JoinActions join={helper.join} boundary={boundary} />
        </div>
      )}
    </>
  );
}
