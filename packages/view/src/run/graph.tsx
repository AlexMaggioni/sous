import type { RunView } from "@sous-run/sdk";
import { Position, ReactFlow, ViewportPortal } from "@xyflow/react";
import { useEffect, useMemo, useRef } from "react";
import { centerGraph } from "../graph/center.ts";
import { Markers } from "../graph/route-edge.tsx";
import { ExitEdge, type ExitEdgeData, type ExitEdgeType, ExitLabels } from "./exit-edge.tsx";
import { layoutRun, type RunLayout, type RunNode } from "./layout.ts";
import { activePaths, lastEdge, lastPart, stepKey, type ThreadFilter, underStep } from "./model.ts";
import { type StepNodeData, StepNode, type StepNodeType } from "./step-node.tsx";

// The run's graph: React Flow at zoom 1 and its natural size inside #canvas, which scrolls. Nothing
// pans, zooms, drags or selects inside React Flow; a click on a box or an arrow calls onSelect. The
// arrows' labels and the branches' names sit in React Flow's viewport portal, after the boxes, so
// Tab reaches every box before any arrow. A workflow's page draws its steps with it too, as a run
// that has not started.

/** What the graph reads of a run. */
export type GraphRun = Pick<RunView, "id" | "frame" | "status" | "at" | "waits" | "events">;

export interface RunGraphProps {
  run: GraphRun;
  /** The step or the arrow the panel and the thread show. */
  selection: ThreadFilter;
  /** The box or arrow a hovered thread row names: a step's key, or from>to. */
  lit: string | null;
  onSelect: (selection: ThreadFilter) => void;
}

const nodeTypes = { step: StepNode };
const edgeTypes = { exit: ExitEdge };

/** The name of a node for an arrow's label: a step's id, "done", or a helper's name. */
const nameOf = (key: string) => (key.startsWith("done:") ? "done" : lastPart(key.replace(/^helper:/, "")));

/** The data of a box, from its node of the layout. */
function nodeData(run: GraphRun, node: RunNode, selection: ThreadFilter, lit: string | null, onSelect: RunGraphProps["onSelect"]): StepNodeData {
  const active = activePaths(run);
  const base = { w: node.w, h: node.h, hl: lit === node.id };
  if ((node.kind === "step" || node.kind === "open") && node.step) {
    const sel = !!selection && "step" in selection && selection.step === node.id;
    return {
      ...base,
      kind: node.kind,
      key: node.id,
      step: node.step,
      lit: active.some((path) => underStep(path, node.id)),
      sel,
      // A second click on the selected step closes its panel.
      onClick: () => onSelect(sel ? null : { step: node.id }),
    };
  }
  if (node.kind === "helper" && node.helper) {
    const helper = node.helper;
    const first = helper.steps[0];
    const key = first ? stepKey(helper, first) : node.id;
    const sel = !!selection && "step" in selection && selection.step === key;
    const state = helper.ended ? "done" : (first?.state ?? "idle");
    return { ...base, kind: "helper", key: helper.path, name: lastPart(helper.path), state, sel, ...(helper.why ? { why: helper.why } : {}), onClick: () => onSelect(sel || !first ? null : { step: key }) };
  }
  const lit2 = node.frame.path ? node.frame.ended : run.status === "done";
  return { ...base, kind: "done", frame: node.frame.path, lit: lit2, sel: false, onClick: () => onSelect(null) };
}

/** The graph's React Flow nodes and edges, from the layout. */
function flowOf(run: GraphRun, layout: RunLayout, selection: ThreadFilter, lit: string | null, onSelect: RunGraphProps["onSelect"]) {
  const nodes: StepNodeType[] = layout.nodes.map((node) => ({
    id: node.id,
    type: "step",
    position: { x: node.x, y: node.y },
    width: node.w,
    height: node.h,
    // An open step's frame lets clicks through to the arrows under it; only its head takes them.
    ...(node.kind === "open" ? { style: { pointerEvents: "none" as const } } : {}),
    // React Flow draws an edge only between handles. These stand in until it measures the nodes.
    handles: [
      { type: "target", position: Position.Top, x: node.w / 2, y: 0 },
      { type: "source", position: Position.Bottom, x: node.w / 2, y: node.h },
    ],
    data: nodeData(run, node, selection, lit, onSelect),
  }));
  const last = lastEdge(run);
  const edges: ExitEdgeType[] = layout.edges.map((edge) => {
    const on = !!selection && "from" in selection && `${selection.from}>${selection.to}` === edge.key;
    const taken = edge.exits.some((exit) => exit.taken > 0);
    const state: ExitEdgeData["state"] = edge.kind === "helper" ? "helper" : edge.key === last ? "last" : taken ? "taken" : undefined;
    const data: ExitEdgeData = {
      path: edge.path,
      offset: edge.offset,
      fromName: nameOf(edge.from),
      toName: nameOf(edge.to),
      exits: edge.exits,
      ...(edge.label ? { label: edge.label } : {}),
      ...(state ? { state } : {}),
      on,
      hl: lit === edge.key,
      onClick: () => onSelect(on ? null : { from: edge.from, to: edge.to }),
    };
    // React Flow's edges take no focus: each arrow's tab stop is its label.
    return { id: edge.key, type: "exit", source: edge.from, target: edge.to, selectable: false, focusable: false, data };
  });
  return { nodes, edges };
}

/** The graph of the run's steps and exits. */
export function RunGraph({ run, selection, lit, onSelect }: RunGraphProps) {
  const layout = useMemo(() => layoutRun(run.frame, activePaths(run)), [run]);
  const flow = useMemo(() => flowOf(run, layout, selection, lit, onSelect), [run, layout, selection, lit, onSelect]);
  const root = useRef<HTMLDivElement>(null);

  // After the run's first layout, the canvas scrolls once to the step at work, else to the first step.
  const centered = useRef<string | null>(null);
  useEffect(() => {
    if (centered.current === run.id) return;
    centered.current = run.id;
    const frame = requestAnimationFrame(() => {
      const canvas = root.current?.closest<HTMLElement>(".canvas");
      if (canvas) centerGraph(canvas);
    });
    return () => cancelAnimationFrame(frame);
  }, [run.id]);

  return (
    <div className="graph" ref={root} style={{ width: layout.width, height: layout.height }}>
      <Markers />
      <ReactFlow
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultViewport={{ x: 0, y: 0, zoom: 1 }}
        minZoom={1}
        maxZoom={1}
        panOnDrag={false}
        panOnScroll={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        autoPanOnNodeFocus={false}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        onNodeClick={(_, node) => node.data.onClick()}
        onPaneClick={() => onSelect(null)}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          {layout.captions.map((caption) => (
            <span key={caption.key} className="frame-cap" style={{ left: caption.x, top: caption.y }}>
              {caption.text}
            </span>
          ))}
          <ExitLabels edges={flow.edges} />
        </ViewportPortal>
      </ReactFlow>
    </div>
  );
}
