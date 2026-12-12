import type { HelperMember, HelperRow, RunStatus } from "../api/contract.ts";
import { useShortPath } from "../api/queries.ts";
import { modelText, programName } from "../format.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { CardHead } from "./head.tsx";
import { JoinActions } from "./join.tsx";

// E's popHelper: the card of a helper run that a member started, with decision 35's text while it
// works.

/** What the helper does now, or, in place of its work, the question it asked its starter. */
function nowOf(helper: HelperRow): string {
  const working = helper.status === "running" || helper.status === "waiting";
  if (working && helper.asks !== undefined) return `Asked ${helper.member}: ${helper.asks}`;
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

/** What the helper is: a plain session, an agent, or a workflow, marked when it was made for this run. */
function whatOf(helper: HelperRow): string {
  if (helper.kind === "workflow") return `The workflow ${helper.workflow?.name ?? helper.name}${helper.workflow?.made ? ", made for this run" : ""}`;
  if (helper.kind === "agent") return `The agent ${helper.members[0]?.name ?? helper.name}`;
  return "A plain session";
}

/** A member's harness, then its model and effort as modelText gives them. */
const settingsOf = (member: HelperMember) => `${programName(member.harness)}, ${modelText(member.model, member.effort)}`;

/**
 * The card of `helper`: who started it, its Now, its last text or result, why its starter started
 * it, what it is, its members' settings, its folder and branch, its session, and Join while the
 * parent run goes on (`ended` false). A branch it shares with its starter says so.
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
  const short = useShortPath();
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
        {helper.why === undefined ? null : (
          <>
            <dt>Why</dt>
            <dd>{helper.why}</dd>
          </>
        )}
        <dt>What</dt>
        <dd>{whatOf(helper)}</dd>
        {helper.kind === "workflow" ? (
          <>
            <dt>Members</dt>
            <dd>
              {helper.members.map((member) => (
                <div key={member.name}>{`${member.name}: ${settingsOf(member)}`}</div>
              ))}
            </dd>
          </>
        ) : helper.members[0] ? (
          <>
            <dt>Settings</dt>
            <dd>{settingsOf(helper.members[0])}</dd>
          </>
        ) : null}
        <dt>Folder</dt>
        <dd className="mono">{short(helper.folder)}</dd>
        {helper.branch === undefined ? null : (
          <>
            <dt>Branch</dt>
            <dd>
              <span className="mono">{helper.branch}</span>
              {helper.sharedBranch ? `, shared with ${helper.member}` : null}
            </dd>
          </>
        )}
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
