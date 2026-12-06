import { Position, ReactFlow, ViewportPortal } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Avatar, RouteView, Run } from "../api/contract.ts";
import type { Lit, Selection } from "../pages/run.tsx";
import { memberLine } from "../pages/solo-card.tsx";
import { centerGraph } from "./center.ts";
import { type LayoutEdge, type LayoutNode, layoutTeam, type TeamLayout } from "./layout.ts";
import { MemberNode, type MemberNodeData, type MemberNodeType } from "./member-node.tsx";
import { Markers, markerOf, RouteEdge, type RouteEdgeData, type RouteEdgeType, RouteStops } from "./route-edge.tsx";

// The team graph of a run: layoutTeam places it as E's graph() does, and React Flow draws it at
// zoom 1 and its natural size inside #canvas, which scrolls natively (DESIGN section 5). Nothing
// pans, zooms, drags or selects inside React Flow; a click on a node or a route calls onSelect.
// The route stops, each route's label button or its hidden stop, sit in React Flow's viewport
// portal, which comes after the nodes, so Tab reaches every node before any route, as in E.

export interface TeamGraphProps {
  run: Run;
  /** The member or route the page shows only. */
  selection: Selection;
  /** What a hover on a thread row lights. */
  lit: Lit;
  /** A click on a member or an arrow, or on the empty canvas, which clears the selection. */
  onSelect: (selection: Selection) => void;
}

const nodeTypes = { member: MemberNode };
/** The member the graph leaves out, with its arrows and its helpers (Q8). */
const OVERSEER = "overseer";
const edgeTypes = { route: RouteEdge };

/**
 * E's labelWidth, which guesses the width from the text: 7.3 px a character of a command and 12
 * more, else 62 for "approval", plus 20 for the fail icon and 24 for the count.
 */
function labelWidth(route: Pick<RouteView, "run" | "approval" | "failLast" | "taken">): number {
  let w = 0;
  if (route.run) w += route.run.length * 7.3 + 12;
  else if (route.approval) w += 62;
  if (route.failLast) w += 20;
  if (route.taken) w += 24;
  return w;
}

/**
 * How often `member` wrote to the person. A member in team.asked with no route there has asked at
 * least once, so the count is never below 1.
 */
function askedCount(run: Run, member: string): number {
  const asks = run.thread.filter(
    (t) => (t.kind === "message" || t.kind === "question" || t.kind === "approval") && t.from === member && t.to.includes("person"),
  );
  return Math.max(1, asks.length);
}

/** The layout of the run's team, without the overseer. It runs again only when the team or the helpers change. */
function useLayout(run: Run): TeamLayout | null {
  const { team: all, helpers: every } = run;
  return useMemo(() => {
    if (!all) return null;
    const shown = (name: string) => name !== OVERSEER;
    const team = {
      ...all,
      members: all.members.filter(shown),
      routes: all.routes.filter((route) => shown(route.from) && shown(route.to)),
      asked: all.asked.filter(shown),
    };
    const helpers = every.filter((helper) => shown(helper.member));
    const labels: Record<string, number> = {};
    for (const route of team.routes) labels[`${route.from}>${route.to}`] = labelWidth(route);
    for (const name of team.asked) labels[`${name}>person`] ??= labelWidth({ approval: false, failLast: false, taken: 1 });
    return layoutTeam(team, labels, helpers);
  }, [all, every]);
}

/** The avatar of a member the run names nowhere else. */
const PLAIN: Avatar = { shape: "circle", color: "slate", picked: { shape: true, color: true } };

/** The names a hover lights: both ends of its route, or its members. */
function litNames(lit: Lit): string[] {
  if (!lit) return [];
  return "members" in lit ? lit.members : [lit.from, lit.to];
}

const sameRoute = (selection: Selection, from: string, to: string) =>
  !!selection && "from" in selection && selection.from === from && selection.to === to;

/**
 * The node's data: its kind, what it shows, and whether it is selected or lit. A click selects the
 * member, done or person by that id, and a helper by its run id.
 */
function nodeData(run: Run, node: LayoutNode, selection: Selection, lit: Lit, onSelect: TeamGraphProps["onSelect"]): MemberNodeData {
  const name = node.kind === "person" ? "person" : node.name;
  const id = node.kind === "helper" ? node.id.slice("helper:".length) : node.id;
  const sel = !!selection && "member" in selection && selection.member === id;
  const base = {
    name,
    w: node.w,
    h: node.h,
    sel,
    hl: litNames(lit).includes(name),
    // A second click on a selected member clears the selection, as in E. A click on done, person
    // or a helper always opens its card.
    onClick: () => onSelect(sel && node.kind === "member" ? null : { member: id }),
  };
  switch (node.kind) {
    case "member": {
      const member = run.members.find((m) => m.name === node.name);
      // E's memberOf: a member the run holds no state for has not started.
      if (!member) {
        const avatar = run.avatars.find((a) => a.member === node.name)?.avatar ?? PLAIN;
        return { ...base, kind: "member", state: "not started", lit: false, setup: node.name === "setup", avatar, line: "not started" };
      }
      return { ...base, kind: "member", state: member.state, lit: member.lit, setup: member.setup, avatar: member.avatar, line: memberLine(run, member) };
    }
    case "done":
      return { ...base, kind: "done", lit: run.status === "done" };
    case "person":
      return { ...base, kind: "person", needs: run.needs.length };
    case "helper":
      return { ...base, kind: "helper", id, joined: run.helpers.find((h) => h.id === id)?.joined ?? false };
  }
}

/** E's state class of a route: ask while its member's need is open, then idle-person, last and taken. */
function stateOf(run: Run, edge: LayoutEdge, count: number, last: boolean): RouteEdgeData["state"] {
  if (edge.kind === "helper") return "helper";
  if (edge.to === "person" && run.needs.some((n) => n.member === edge.from)) return "ask";
  if (edge.to === "person" && !count) return "idle-person";
  if (last) return "last";
  if (count) return "taken";
  return undefined;
}

/** The graph's React Flow nodes and edges, from the layout. `focused` is the route whose stop has focus. */
function flowOf(run: Run, layout: TeamLayout, selection: Selection, lit: Lit, focused: string | null, onSelect: TeamGraphProps["onSelect"]) {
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
    data: nodeData(run, node, selection, lit, onSelect),
  }));
  const routes = new Map((run.team?.routes ?? []).map((r) => [`${r.from}>${r.to}`, r]));
  const litKey = lit && "from" in lit ? `${lit.from}>${lit.to}` : null;
  const edges: RouteEdgeType[] = layout.edges.map((edge) => {
    // React Flow's edges take no focus: each route's tab stop is in RouteStops.
    const base = { id: edge.key, type: "route" as const, source: edge.from, target: edge.to, selectable: false, focusable: false };
    if (edge.kind === "helper") {
      const data: RouteEdgeData = { path: edge.path, origin, state: "helper", on: false, hl: false, focus: false };
      return { ...base, data };
    }
    const route = routes.get(edge.key);
    const count = route ? route.taken : askedCount(run, edge.from);
    const state = stateOf(run, edge, count, route?.last ?? false);
    const on = sameRoute(selection, edge.from, edge.to);
    const select = () => onSelect(on ? null : { from: edge.from, to: edge.to });
    const label = {
      x: (edge.label?.x ?? 0) + origin.x,
      y: (edge.label?.y ?? 0) + origin.y,
      ...(route?.run ? { run: route.run } : {}),
      approval: route?.approval ?? false,
      failLast: route?.failLast ?? false,
      count,
    };
    const data: RouteEdgeData = {
      path: edge.path,
      origin,
      route: { from: edge.from, to: edge.to },
      state,
      marker: markerOf(state),
      label,
      on,
      hl: edge.key === litKey,
      focus: edge.key === focused,
      onClick: select,
    };
    return { ...base, data };
  });
  return { nodes, edges };
}

/** E's graph of the run's team. */
export function TeamGraph({ run, selection, lit, onSelect }: TeamGraphProps) {
  const layout = useLayout(run);
  const root = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const flow = useMemo(
    () => (layout ? flowOf(run, layout, selection, lit, focused, onSelect) : null),
    [run, layout, selection, lit, focused, onSelect],
  );

  // After a run's first layout, the canvas scrolls once to the member that holds the work.
  const centered = useRef<string | null>(null);
  useEffect(() => {
    if (!layout || centered.current === run.id) return;
    centered.current = run.id;
    const frame = requestAnimationFrame(() => {
      const canvas = root.current?.closest<HTMLElement>(".canvas");
      if (canvas) centerGraph(canvas);
    });
    return () => cancelAnimationFrame(frame);
  }, [layout, run.id]);

  if (!layout || !flow) return <div className="graph" />;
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
        // The node's button takes the click, and React Flow passes it on here. With no click
        // handler React Flow turns the node's pointer events off.
        onNodeClick={(_, node) => node.data.onClick()}
        onPaneClick={() => onSelect(null)}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          <RouteStops edges={flow.edges} onFocus={setFocused} />
        </ViewportPortal>
      </ReactFlow>
    </div>
  );
}
