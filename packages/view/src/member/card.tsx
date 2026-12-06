import { Drawer } from "@base-ui/react/drawer";
import { Popover } from "@base-ui/react/popover";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { MemberView, Run } from "../api/contract.ts";
import { ENDED, memberLine } from "../pages/solo-card.tsx";
import { AvatarSvg } from "../ui/avatar.tsx";
import { MemberIcon } from "../ui/icons.tsx";
import { focusQuiet } from "../ui/panel.ts";
import { useMedia } from "../ui/use-media.ts";
import { EndCard } from "./end-card.tsx";
import { CardHead } from "./head.tsx";
import { HelperCard } from "./helper-card.tsx";
import { JoinActions } from "./join.tsx";

// E's cards on the run page: a member's popMember, the end nodes' popEnd and a helper's popHelper.
// The route's $member names the card: a member's name, "done", "person", or a helper's id. Above
// 760 wide the card is a Popover beside its graph node. At 760 or less it is a Drawer from the
// bottom. A member's card has Message and Join, a helper's Join only. Escape, Close or a swipe gives
// focus back to the node, with no scroll, and closes the card.

const PHONE = "(max-width: 760px)";


/** The graph node of `id`, a .react-flow__node with that data-id, else the canvas. */
function nodeOf(id: string): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>("#canvas .react-flow__node");
  return [...nodes].find((node) => node.dataset.id === id) ?? document.getElementById("canvas");
}

/** The control of the graph node `id`: its button, else the node, else the canvas. */
function controlOf(id: string): HTMLElement | null {
  const node = nodeOf(id);
  return node?.querySelector<HTMLElement>("button") ?? node;
}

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

/** E's Agent row: built in for setup, a link to the agent's page, or the agent's name. */
function agentOf(run: Run, member: MemberView): ReactNode {
  if (member.setup) return "built in";
  if (member.agentFile)
    return (
      <Link to="/agents/$name" params={{ name: member.agent }}>
        {member.agent}
      </Link>
    );
  return run.size === "session" ? "none, a plain Claude Code session" : member.agent;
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
            <dd>{member.model ? (member.effort ? `${member.model}, ${member.effort} effort` : member.model) : "The program's default model"}</dd>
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
 * "See its messages" without. A member's Message calls `onMessage` with its name.
 */
export function MemberCard(props: { run: Run; member: string; onClose: () => void; onOpenThread: (focus: boolean) => void; onMessage: (member: string) => void }) {
  const { run, member, onClose, onOpenThread, onMessage } = props;
  const phone = useMedia(PHONE);
  const titleId = useId();
  const popup = useRef<HTMLDivElement>(null);
  // The node and the canvas come from the graph, which may draw after the card. Each render, as
  // when the run reads again each second, finds them again.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [boundary, setBoundary] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = nodeOf(member);
    if (node !== anchor) setAnchor(node);
    const wrap = document.getElementById("canvas-wrap");
    if (wrap !== boundary) setBoundary(wrap);
  });

  /** Closes the card and gives focus, with no scroll, to its node, or to `target`, such as the box. */
  const close = (target: () => HTMLElement | null = () => controlOf(member)) => {
    focusQuiet(target)();
    onClose();
  };

  const view = run.members.find((each) => each.name === member);
  const helper = run.helpers.find((each) => each.id === member);
  const end = member === "done" || member === "person" ? member : undefined;
  const menuBoundary = phone ? null : boundary;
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
  const className = end ? "pop small" : "pop";
  const first = focusQuiet(() => popup.current?.querySelector<HTMLElement>("button, a"));

  if (phone) {
    return (
      <Drawer.Root open onOpenChange={(open) => (open ? undefined : close())} swipeDirection="down">
        <Drawer.Portal>
          <Drawer.Backdrop className="sheet-scrim" />
          <Drawer.Viewport>
            <Drawer.Popup ref={popup} className={className} aria-labelledby={titleId} initialFocus={first} finalFocus={false}>
              {body}
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }
  return (
    // Only Escape closes the card. A click outside it, such as on another node, selects that instead.
    <Popover.Root open modal={false} onOpenChange={(open, details) => (open || details.reason !== "escape-key" ? undefined : close())}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="right"
          align="start"
          sideOffset={12}
          collisionBoundary={boundary ?? "clipping-ancestors"}
          collisionPadding={8}
          collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "end" }}
          positionMethod="fixed"
          style={{ zIndex: 40 }}
        >
          {/* style.css makes .pop fixed. Here the positioner places it, so the popup stays in its flow. */}
          <Popover.Popup ref={popup} className={className} style={{ position: "static" }} aria-labelledby={titleId} initialFocus={first} finalFocus={false}>
            {body}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
