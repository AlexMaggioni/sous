import { Position } from "@xyflow/react";
import type { Avatar, TeamGraph, WorkflowMember, WorkflowView } from "../api/contract.ts";
import { labelWidth } from "./flow-graph.tsx";
import type { LayoutNode, TeamLayout } from "./layout.ts";
import type { MemberNodeData, MemberNodeType } from "./member-node.tsx";
import { markerOf, type RouteEdgeData, type RouteEdgeType } from "./route-edge.tsx";

// The nodes and edges of a workflow's graph, E's graph() with no run (app.js:302-303): each member
// shows its agent's line, no node has a state, and no route has a count or a selection.

/** The avatar of a member the workflow names nowhere else. */
const PLAIN: Avatar = { shape: "circle", color: "slate", picked: { shape: true, color: true } };

/** Each route's label width by its key, from>to, from its command or approval only. */
export function workflowLabels(team: TeamGraph): Record<string, number> {
  const labels: Record<string, number> = {};
  for (const route of team.routes) labels[`${route.from}>${route.to}`] = labelWidth({ ...route, failLast: false, taken: 0 });
  return labels;
}

/**
 * A member's model and effort, as E writes them: "opus, high effort". A missing model or effort
 * reads "default" (G13).
 */
export function modelOf(member: Pick<WorkflowMember, "model" | "effort">): string {
  return `${member.model ?? "default"}, ${member.effort ?? "default"} effort`;
}

/** E's sub line of a workflow member: setup's, its model and effort, or the plain session's. */
function subOf(member: WorkflowMember | undefined): string {
  if (member?.setup) return "built in, readies the worktree";
  if (member?.agentFile) return modelOf(member);
  return "no agent file, a plain session";
}

/** A node's data. A click toggles the card of the member, done or person. */
function nodeData(workflow: WorkflowView, node: LayoutNode, selection: string | null, onSelect: (selection: string | null) => void): MemberNodeData {
  const sel = selection === node.id;
  const base = { name: node.name, w: node.w, h: node.h, sel, hl: false, onClick: () => onSelect(sel ? null : node.id) };
  if (node.kind === "done") return { ...base, kind: "done", lit: false };
  if (node.kind === "person") return { ...base, kind: "person", needs: 0 };
  const member = workflow.members.find((m) => m.member === node.name);
  return { ...base, kind: "workflow", setup: member?.setup ?? node.name === "setup", avatar: member?.avatar ?? PLAIN, sub: subOf(member) };
}

/**
 * The graph's React Flow nodes and edges, from the layout. A route to the person is E's
 * idle-person. A route with a command or approval has its label, which selects nothing.
 */
export function workflowFlow(workflow: WorkflowView, layout: TeamLayout, selection: string | null, onSelect: (selection: string | null) => void) {
  const { origin } = layout;
  const nodes: MemberNodeType[] = layout.nodes.map((node) => ({
    id: node.id,
    type: "member",
    position: { x: node.x + origin.x, y: node.y + origin.y },
    width: node.w,
    height: node.h,
    // React Flow draws an edge only between handles. These stand in until it measures the nodes.
    handles: [
      { type: "target", position: Position.Top, x: node.w / 2, y: 0 },
      { type: "source", position: Position.Bottom, x: node.w / 2, y: node.h },
    ],
    data: nodeData(workflow, node, selection, onSelect),
  }));
  const routes = new Map((workflow.team?.routes ?? []).map((r) => [`${r.from}>${r.to}`, r]));
  const edges: RouteEdgeType[] = layout.edges.map((edge) => {
    const route = routes.get(edge.key);
    const state: RouteEdgeData["state"] = edge.to === "person" ? "idle-person" : undefined;
    const labeled = !!(route?.run || route?.approval);
    const label = {
      x: (edge.label?.x ?? 0) + origin.x,
      y: (edge.label?.y ?? 0) + origin.y,
      ...(route?.run ? { run: route.run } : {}),
      approval: route?.approval ?? false,
      failLast: false,
      count: 0,
    };
    const data: RouteEdgeData = {
      path: edge.path,
      origin,
      route: { from: edge.from, to: edge.to },
      state,
      marker: markerOf(state),
      ...(labeled ? { label } : {}),
      on: false,
      hl: false,
      focus: false,
    };
    // React Flow's edges take no focus. A labeled route's button is its tab stop.
    return { id: edge.key, type: "route" as const, source: edge.from, target: edge.to, selectable: false, focusable: false, data };
  });
  return { nodes, edges };
}
