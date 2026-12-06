import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import type { WorkflowMember, WorkflowView } from "../api/contract.ts";
import { placeOf } from "../api/queries.ts";
import { modelOf } from "../graph/workflow-flow.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { CardPanel, controlOf, useCardPlace } from "./card-panel.tsx";
import { CardHead } from "./head.tsx";

// The cards of a workflow's graph: the workflow branch of E's popMember (app.js:804-810), and E's
// popEnd with no run. The card sits in the same frame as a run's cards. Escape or Close gives
// focus back to the node, with no scroll, and closes the card.

/** E's line on what the member does: setup's, its agent's description, or the plain session's. */
function whatOf(member: WorkflowMember): string | undefined {
  if (member.setup) return "Built in. It readies the run's worktree: installs the packages and runs the tests once.";
  if (member.agentFile) return member.description;
  return "No agent file. It runs as a plain session.";
}

/**
 * E's Agent row: a link to the agent's page, with the workflow's project, or ~ for a user's
 * workflow (sous serve answers a project with no such agent with the user's), else "built in"
 * for setup, else the agent's name.
 */
function agentOf(workflow: WorkflowView, member: WorkflowMember): ReactNode {
  if (member.setup) return "built in";
  if (!member.agentFile) return member.agent;
  return (
    <Link to="/agents/$name" params={{ name: member.agent }} search={{ project: placeOf(workflow.project) }}>
      {member.agent}
    </Link>
  );
}

/** The body of a member's card. */
function MemberBody({ workflow, member, titleId, onClose }: { workflow: WorkflowView; member: WorkflowMember; titleId: string; onClose: () => void }) {
  const what = whatOf(member);
  const avatar = member.setup ? { kind: "setup" as const } : member.avatar;
  return (
    <>
      <CardHead avatar={<AvatarSvg spec={avatar} letter={member.member.charAt(0).toUpperCase()} size={28} />} name={member.member} titleId={titleId} onClose={onClose} />
      {what ? <div className="pop-sec">{what}</div> : null}
      <dl className="kv">
        <dt>Agent</dt>
        <dd>{agentOf(workflow, member)}</dd>
        {!member.setup && member.agentFile ? (
          <>
            <dt>Model</dt>
            <dd>{modelOf(member)}</dd>
          </>
        ) : null}
        {member.fresh ? (
          <>
            <dt>Session</dt>
            <dd>a fresh one each turn</dd>
          </>
        ) : null}
        <dt>Hands to</dt>
        <dd>{member.to.map((to) => (to === "person" ? "you" : to)).join(", ")}</dd>
      </dl>
    </>
  );
}

/** E's popEnd with no run: how a handoff to done ends a run, or how a member reaches you. */
function EndBody({ end, titleId, onClose }: { end: "done" | "person"; titleId: string; onClose: () => void }) {
  const done = end === "done";
  return (
    <>
      <CardHead avatar={<AvatarSvg spec={{ kind: done ? "done" : "you" }} size={24} />} name={done ? "done" : "you"} titleId={titleId} onClose={onClose} />
      <div className="pop-sec">{done ? "A handoff to done ends the run. Its message is the result." : "A member that hands to you waits for your answer in the thread."}</div>
    </>
  );
}

/** The card of `member` on `workflow`'s graph: a member's name, "done" or "person". `onClose` clears the selection. */
export function WorkflowCard({ workflow, member, onClose }: { workflow: WorkflowView; member: string; onClose: () => void }) {
  const place = useCardPlace(member);
  const titleId = useId();
  const close = () => {
    focusQuiet(() => controlOf(member))();
    onClose();
  };
  const view = workflow.members.find((each) => each.member === member);
  const end = member === "done" || member === "person" ? member : undefined;
  let body: ReactNode;
  if (view) body = <MemberBody workflow={workflow} member={view} titleId={titleId} onClose={close} />;
  else if (end) body = <EndBody end={end} titleId={titleId} onClose={close} />;
  else return null;
  return (
    <CardPanel place={place} className={end ? "pop small" : "pop"} titleId={titleId} onDismiss={close}>
      {body}
    </CardPanel>
  );
}
