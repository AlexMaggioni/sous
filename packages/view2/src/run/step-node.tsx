import type { StepView } from "@sous-run/sdk";
import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { AvatarSvg } from "../ui/avatar.tsx";
import { StateIcon, type StateWord } from "../ui/icons.tsx";
import { entriesWord } from "./model.ts";

// A box of the run's graph: a step, a frame's done, or a helper beside the step that started it.
// Each is one button, so each is one tab stop. A workflow or parallel step that opens in place is a
// frame drawn round its child frames, whose head is the step's button. React Flow places the box;
// the handles only let it draw the arrows, which take their paths from the layout.

/** The height of an open step's head button. */
const HEAD_H = 44;

export type StepNodeData = {
  w: number;
  h: number;
  /** The step panel is open on this box. */
  sel: boolean;
  /** A hovered thread row names this box. */
  hl: boolean;
  /** What a click does. React Flow's onNodeClick calls it, since the click bubbles there. */
  onClick: () => void;
} & (
  /** lit while one of the step's entries is at work or waits for the person. */
  | { kind: "step" | "open"; key: string; step: StepView; lit: boolean }
  | { kind: "done"; frame: string; lit: boolean }
  /** why: what the starter gave start as its why, shown as the box's title. */
  | { kind: "helper"; key: string; name: string; state: StateWord; why?: string }
);

export type StepNodeType = Node<StepNodeData, "step">;

/** The word under a step's name for its kind: its agent, or the kind. */
const kindWord = (step: StepView): string => (step.kind === "agent" ? (step.agent ?? "agent") : step.kind);

/** The classes of a step's button: its state, whether it is lit, and .sel and .hl. */
function stepClass(data: StepNodeData & { kind: "step" | "open" }): string {
  const { step, lit } = data;
  const cls = ["node", "step"];
  if (data.kind === "open") cls.push("open-head");
  if (step.state === "idle" && !step.entries.length) cls.push("notstarted");
  if (step.state === "running") cls.push("working");
  if (step.state === "waiting") cls.push("asking");
  if (step.state === "blocked") cls.push("blocked");
  if (step.state === "failed") cls.push("failed");
  if (lit) cls.push("lit");
  if (data.sel) cls.push("sel");
  if (data.hl) cls.push("hl");
  return cls.join(" ");
}

/** The inside of a step's button: its avatar or mark, its name and kind, its state and entries. */
function StepInside({ step }: { step: StepView }) {
  const spec = step.kind === "agent" ? (step.avatar ?? { shape: "circle" as const, color: "slate" as const }) : { kind: step.kind };
  const n = step.entries.length;
  return (
    <>
      <span className="nt">
        <AvatarSvg spec={spec} letter={(step.agent ?? step.id).charAt(0).toUpperCase()} size={24} />
        <span className="nn">{step.id}</span>
        <span className="k">{kindWord(step)}</span>
      </span>
      <span className="ns">
        <StateIcon state={step.state} />
        <span>{n ? `${step.state}, ${entriesWord(n)}` : step.state}</span>
      </span>
    </>
  );
}

/** A box of the run's graph, with React Flow's hidden handles. */
export function StepNode({ data }: NodeProps<StepNodeType>) {
  const box = { left: 0, top: 0, width: data.w, height: data.h };
  let inside;
  switch (data.kind) {
    case "step":
      inside = (
        <button type="button" className={stepClass(data)} data-step={data.key} style={box}>
          <StepInside step={data.step} />
        </button>
      );
      break;
    case "open":
      inside = (
        <div className={`frame-box${data.sel ? " sel" : ""}`} data-open={data.key} style={{ width: data.w, height: data.h }}>
          {/* The node lets clicks through its frame (graph.tsx), so its head takes them back. */}
          <button type="button" className={stepClass(data)} data-step={data.key} style={{ ...box, height: HEAD_H, pointerEvents: "auto" }}>
            <StepInside step={data.step} />
          </button>
        </div>
      );
      break;
    case "done":
      inside = (
        <button type="button" className={`node end${data.lit ? " done-lit" : ""}${data.sel ? " sel" : ""}`} data-done={data.frame} style={box}>
          <span className="nt">
            {data.lit ? <StateIcon state="done" /> : null}
            done
          </span>
        </button>
      );
      break;
    case "helper":
      inside = (
        <button type="button" className={`node helper${data.sel ? " sel" : ""}${data.hl ? " hl" : ""}`} data-helper={data.key} title={data.why} style={box}>
          <AvatarSvg spec={{ kind: "helper" }} letter={data.name.charAt(0).toUpperCase()} size={20} />
          <span className="nt">{data.name}</span>
          <span className="k">{data.state === "running" ? "helper" : data.state}</span>
        </button>
      );
      break;
  }
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      {inside}
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}
