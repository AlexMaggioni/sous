import { Link, useNavigate } from "@tanstack/react-router";
import { useId, type ReactNode } from "react";
import type { MemberView, Run } from "../api/contract.ts";
import { modelText, programName } from "../format.ts";
import { ENDED, memberLine } from "../pages/solo-card.tsx";
import { AvatarSvg } from "../ui/avatar.tsx";
import { MemberIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { CardPanel, controlOf, useCardPlace } from "./card-panel.tsx";
import { EndCard } from "./end-card.tsx";
import { CardHead } from "./head.tsx";
import { HelperCard } from "./helper-card.tsx";
import { JoinActions } from "./join.tsx";

// E's cards on the run page: a member's popMember, the end nodes' popEnd and a helper's popHelper.
// The route's $member names the card: a member's name, "done", "person", or a helper's id. The
// card sits in card-panel.tsx's frame: a Popover beside its graph node above 760 wide, a Drawer
// from the bottom at 760 or less. A member's card has Message and Join, a helper's Join only.
// Escape, Close or a swipe gives focus back to the node, with no scroll, and closes the card.

/** E's Now of a member: what it does, or why it waits. */
function nowOf(run: Run, member: MemberView): string {
  switch (member.state) {
    case "joined":
      return "You are in this session. The run waits for you to leave.";
    case "working":
    case "asking":
      return member.now || memberLine(run, member);
    case "not started":
      return "Not started. It starts when a member hands to it.";
    case "done":
      return "Done, nothing to do now.";
    case "stopped":
      return "Stopped with the run.";
    default:
      return "Idle. It handed the work on and waits for its next turn.";
  }
}

/**
 * E's Agent row: built in for setup, a link to the agent's page with the run's project dir (sous
 * serve answers it with that project's agent, else the user's), the program a session's member with
 * no agent file runs on, or the agent's name.
 */
function agentOf(run: Run, member: MemberView): ReactNode {
  if (member.setup) return "built in";
  if (member.agentFile)
    return (
      <Link to="/agents/$name" params={{ name: member.agent }} search={{ project: run.project.dir }}>
        {member.agent}
      </Link>
    );
  return run.size === "session" ? `none, a plain ${programName(member.program)} session` : member.agent;
}

/** E's popMember on a run. `onSeeMessages` and `onMessage` are E's see-msgs and message actions. */
function MemberBody(props: {
  run: Run;
  member: MemberView;
  titleId: string;
  boundary: Element | null;
  onClose: () => void;
  onSeeMessages: () => void;
  onMessage: (member: string) => void;
}) {
  const { run, member, titleId, boundary, onClose, onSeeMessages, onMessage } = props;
  const navigate = useNavigate();
  const helpers = run.helpers.filter((helper) => helper.member === member.name);
  const status = (
    <>
      <MemberIcon state={member.state} />
      {memberLine(run, member)}
    </>
  );
  return (
    <>
      <CardHead
        avatar={<AvatarSvg spec={member.avatar} letter={member.name.charAt(0).toUpperCase()} size={28} />}
        name={member.name}
        titleId={titleId}
        status={status}
        onClose={onClose}
      />
      <div className="pop-sec">
        <div className="lbl">Now</div>
        <div className="now">{nowOf(run, member)}</div>
      </div>
      <div className="pop-sec">
        <div className="lbl">Last text</div>
        <div className="quote">{member.last || <span className="muted">Nothing yet.</span>}</div>
      </div>
      <dl className="kv">
        <dt>Agent</dt>
        <dd>{agentOf(run, member)}</dd>
        {member.setup ? null : (
          <>
            <dt>Model</dt>
            <dd>{modelText(member.model, member.effort)}</dd>
          </>
        )}
        {member.fresh ? (
          <>
            <dt>Session</dt>
            <dd>a fresh one each turn</dd>
          </>
        ) : null}
        {helpers.length > 0 ? (
          <>
            <dt>Helpers</dt>
            <dd>
              {helpers.map((helper, index) => (
                <span key={helper.id}>
                  {index > 0 ? ", " : null}
                  <button
                    type="button"
                    className="who link-who"
                    onClick={() => void navigate({ to: "/runs/$id/$member", params: { id: run.id, member: helper.id }, replace: true })}
                  >
                    {helper.name}
                  </button>
                </span>
              ))}
            </dd>
          </>
        ) : null}
      </dl>
      <button
        type="button"
        className="btn sm phone-only see-msgs"
        onClick={() => {
          void navigate({ to: "/runs/$id", params: { id: run.id }, search: { member: member.name }, replace: true });
          onSeeMessages();
        }}
      >
        See its messages
      </button>
      {ENDED.includes(run.status) ? null : (
        <div className="pop-actions">
          <JoinActions join={member.join} boundary={boundary} joined={member.state === "joined"} onMessage={() => onMessage(member.name)} />
        </div>
      )}
    </>
  );
}

/**
 * E's member card of `member` on `run`, which closes back to /runs/$id. E's openThread is
 * `onOpenThread`: the person card's Answer calls it with focus on the box, as the strip does, and
 * "See its messages" without. A member's Message calls `onMessage` with its name. With `enter`,
 * the default, the card grows in as it opens (CardPanel).
 */
export function MemberCard(props: {
  run: Run;
  member: string;
  enter?: boolean;
  onClose: () => void;
  onOpenThread: (focus: boolean) => void;
  onMessage: (member: string) => void;
}) {
  const { run, member, enter, onClose, onOpenThread, onMessage } = props;
  const place = useCardPlace(member);
  const titleId = useId();

  /** Closes the card and gives focus, with no scroll, to its node, or to `target`, such as the box. */
  const close = (target: () => HTMLElement | null = () => controlOf(member)) => {
    focusQuiet(target)();
    onClose();
  };

  const view = run.members.find((each) => each.name === member);
  const helper = run.helpers.find((each) => each.id === member);
  const end = member === "done" || member === "person" ? member : undefined;
  const menuBoundary = place.phone ? null : place.boundary;
  let body: ReactNode;
  if (view)
    body = (
      <MemberBody
        run={run}
        member={view}
        titleId={titleId}
        boundary={menuBoundary}
        onClose={() => close()}
        onSeeMessages={() => onOpenThread(false)}
        onMessage={onMessage}
      />
    );
  else if (end)
    body = (
      <EndCard
        end={end}
        run={run}
        titleId={titleId}
        onClose={() => close()}
        onAnswer={() => {
          onClose();
          onOpenThread(true);
        }}
      />
    );
  else if (helper)
    body = <HelperCard helper={helper} ended={ENDED.includes(run.status)} titleId={titleId} boundary={menuBoundary} onClose={() => close()} />;
  else return null;
  return (
    <CardPanel place={place} className={end ? "pop small" : "pop"} titleId={titleId} enter={enter} onDismiss={() => close()}>
      {body}
    </CardPanel>
  );
}
