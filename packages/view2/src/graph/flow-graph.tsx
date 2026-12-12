import { ReactFlow, ViewportPortal } from "@xyflow/react";
import type { Ref } from "react";
import type { RouteView } from "../api/contract.ts";
import type { TeamLayout } from "./layout.ts";
import { MemberNode, type MemberNodeType } from "./member-node.tsx";
import { Markers, RouteEdge, type RouteEdgeType, RouteStops } from "./route-edge.tsx";

// The drawing a run's team graph and a workflow's graph share: React Flow at zoom 1 and its
// natural size inside #canvas, which scrolls natively (DESIGN section 5). Nothing pans, zooms,
// drags or selects inside React Flow; a click on a node calls its data's onClick. The route stops,
// each route's label button or its hidden stop, sit in React Flow's viewport portal, which comes
// after the nodes, so Tab reaches every node before any route, as in E.

/**
 * E's labelWidth, which guesses the width from the text: 7.3 px a character of a command and 12
 * more, else 62 for "approval", plus 20 for the fail icon and 24 for the count.
 */
export function labelWidth(route: Pick<RouteView, "run" | "approval" | "failLast" | "taken">): number {
  let w = 0;
  if (route.run) w += route.run.length * 7.3 + 12;
  else if (route.approval) w += 62;
  if (route.failLast) w += 20;
  if (route.taken) w += 24;
  return w;
}

const nodeTypes = { member: MemberNode };
const edgeTypes = { route: RouteEdge };

export interface FlowGraphProps {
  /** The layout the nodes and edges come from, which sets the graph's size. */
  layout: TeamLayout;
  nodes: MemberNodeType[];
  edges: RouteEdgeType[];
  /** A click on the empty graph. */
  onPaneClick: () => void;
  /** A route's hidden stop took focus, by its key, or lost it, with null. */
  onFocusRoute: (key: string | null) => void;
  /** The .graph box. */
  graphRef?: Ref<HTMLDivElement>;
}

/** E's .graph: the arrowheads, then React Flow with the nodes, the edges and the route stops. */
export function FlowGraph({ layout, nodes, edges, onPaneClick, onFocusRoute, graphRef }: FlowGraphProps) {
  return (
    <div className="graph" ref={graphRef} style={{ width: layout.width, height: layout.height }}>
      <Markers />
      <ReactFlow
        nodes={nodes}
        edges={edges}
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
        // The node's button takes the click, and React Flow passes it on here. With no click
        // handler React Flow turns the node's pointer events off.
        onNodeClick={(_, node) => node.data.onClick()}
        onPaneClick={onPaneClick}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          <RouteStops edges={edges} onFocus={onFocusRoute} />
        </ViewportPortal>
      </ReactFlow>
    </div>
  );
}
