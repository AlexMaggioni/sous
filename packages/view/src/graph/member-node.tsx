import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import type { Avatar, MemberWord } from "../api/contract.ts";
import { AvatarSvg } from "../ui/avatar.tsx";
import { MemberIcon, RunIcon } from "../ui/icons.tsx";

// A box on the team graph, as E's graph() draws it: a member, done, "you", or a helper, and on a
// workflow's graph a member with E's sub line in place of a state. Each is one
// <button>, so each is one tab stop. React Flow places it; the handles only let React Flow draw the
// edges, which take their paths from layoutTeam, so flow.css hides them.

/** What a node shows besides its kind. */
export type MemberNodeData = {
  /** The member's name, "done", "person", or the helper's name. */
  name: string;
  w: number;
  h: number;
  /** The selection names this node (E's .sel). */
  sel: boolean;
  /** A hovered thread row names this node (E's .hl). */
  hl: boolean;
  /** What a click on the node does. React Flow's onNodeClick calls it, since the click bubbles there. */
  onClick: () => void;
} & (
  /** lit is the member that holds the work (E's holder), and line E's memberLine. */
  | { kind: "member"; state: MemberWord; lit: boolean; setup: boolean; avatar: Avatar; line: string }
  /** A member of a workflow, which has no state: sub is E's line of its agent (app.js:303). */
  | { kind: "workflow"; setup: boolean; avatar: Avatar; sub: string }
  | { kind: "done"; lit: boolean }
  /** needs counts the open needs; "you" asks while one is open. */
  | { kind: "person"; needs: number }
  | { kind: "helper"; id: string; joined: boolean }
);

export type MemberNodeType = Node<MemberNodeData, "member">;

/** E's classes of a node: its kind, its state, and .sel and .hl. */
function classOf(data: MemberNodeData): string {
  const cls = ["node"];
  if (data.kind === "member") {
    const { state, lit, setup } = data;
    if (state === "not started") cls.push("notstarted");
    if (state === "working") cls.push("working");
    if (state === "asking") cls.push("asking");
    if (state === "joined") cls.push("joined");
    if (lit) cls.push("lit");
    if (setup) cls.push("setup");
  } else if (data.kind === "workflow") {
    if (data.setup) cls.push("setup");
  } else if (data.kind === "done") cls.push("end", ...(data.lit ? ["done-lit"] : []));
  else if (data.kind === "person") cls.push("end", "person", ...(data.needs > 0 ? ["asking"] : []));
  else cls.push("helper", ...(data.joined ? ["joined"] : []));
  if (data.sel) cls.push("sel");
  if (data.hl) cls.push("hl");
  return cls.join(" ");
}

/** E's data attributes: data-member, data-end or data-helper, and data-name. */
function marksOf(data: MemberNodeData): Record<string, string> {
  if (data.kind === "member" || data.kind === "workflow") return { "data-member": data.name, "data-name": data.name };
  if (data.kind === "helper") return { "data-helper": data.id, "data-name": data.name };
  return { "data-end": data.kind, "data-name": data.kind };
}

/** What sits inside the button, as E's graph() writes it. */
function Inside({ data }: { data: MemberNodeData }) {
  switch (data.kind) {
    case "member": {
      const { setup, name } = data;
      return (
        <>
          <span className="nt">
            <AvatarSvg spec={setup ? { kind: "setup" } : data.avatar} letter={name.charAt(0).toUpperCase()} size={setup ? 20 : 24} />
            <span className="nn">{name}</span>
          </span>
          <span className="ns">
            <MemberIcon state={data.state} />
            <span>{data.line}</span>
          </span>
        </>
      );
    }
    case "workflow": {
      const { setup, name } = data;
      return (
        <>
          <span className="nt">
            <AvatarSvg spec={setup ? { kind: "setup" } : data.avatar} letter={name.charAt(0).toUpperCase()} size={setup ? 20 : 24} />
            <span className="nn">{name}</span>
          </span>
          <span className="ns">
            <span>{data.sub}</span>
          </span>
        </>
      );
    }
    case "done":
      return (
        <span className="nt">
          {data.lit ? <RunIcon status="done" /> : null}
          done
        </span>
      );
    case "person":
      return (
        <span className="nt">
          <AvatarSvg spec={{ kind: "you" }} size={20} />
          you
          {data.needs > 1 ? <span className="cnt">{data.needs}</span> : null}
        </span>
      );
    case "helper":
      return (
        <>
          <AvatarSvg spec={{ kind: "helper" }} letter={data.name.charAt(0).toUpperCase()} size={20} />
          <span className="nt">{data.name}</span>
          <span className="k">{data.joined ? "joined" : "helper"}</span>
        </>
      );
  }
}

/** A node of the team graph: E's .node button at its box, with React Flow's hidden handles. */
export function MemberNode({ data }: NodeProps<MemberNodeType>) {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <button
        type="button"
        className={classOf(data)}
        {...marksOf(data)}
        style={{ left: 0, top: 0, width: data.w, height: data.h }}
      >
        <Inside data={data} />
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}
